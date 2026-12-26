import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { getSessionCookieName } from "@/lib/edition";
import { db, transaction } from "./database";

const SESSION_SECONDS = 30 * 24 * 60 * 60;
const SESSION_RENEW_AFTER_MS = 60 * 60 * 1000;
const LOGIN_WINDOW = 15 * 60 * 1000;
const MAX_ATTEMPTS = 10;
const MAX_CONCURRENT_PASSWORD_CHECKS = 8;
const deriveKey = promisify(scrypt) as (
  password: string, salt: Buffer, keyLength: number, options: { N: number; r: number; p: number }
) => Promise<Buffer>;
const passwordOptions = { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 };
const dummyPassword = `${Buffer.alloc(16).toString("hex")}:${Buffer.alloc(64).toString("hex")}`;
let activePasswordChecks = 0;

export interface Account {
  id: string;
  username: string;
  role: "admin" | "user";
}

export interface ManagedAccount extends Account {
  enabled: number;
  createdAt: number;
  deletedAt: number | null;
}

export class AccountInputError extends Error {}
export class AccountRateLimitError extends Error {}

export function parseUsername(value: unknown): string {
  const name = typeof value === "string" ? value.trim().toLowerCase() : "";
  if (!/^[\p{L}\p{N}_.-]{2,40}$/u.test(name)) {
    throw new AccountInputError("账号需为 2–40 个字，可用字母、数字、点、下划线和连字符");
  }
  return name;
}

function validatePassword(value: unknown): string {
  if (typeof value !== "string" || value.length < 8 || value.length > 256) {
    throw new AccountInputError("密码需为 8–256 个字符");
  }
  return value;
}

async function hashPassword(password: string, salt = randomBytes(16)): Promise<string> {
  const hash = await deriveKey(password, salt, 64, passwordOptions);
  return `${salt.toString("hex")}:${hash.toString("hex")}`;
}

function digest(value: string) {
  return createHash("sha256").update(value).digest();
}

function sessionHash(token: string) {
  return digest(token).toString("hex");
}

function setSessionCookie(jar: Awaited<ReturnType<typeof cookies>>, token: string) {
  jar.set(getSessionCookieName(), token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production" && process.env.KADA_INSECURE_HTTP !== "1",
    path: "/",
    maxAge: SESSION_SECONDS,
  });
}

function accountByUsername(username: string) {
  return db().prepare(`
    SELECT id, username, role, enabled, hidden, password_hash AS passwordHash
    FROM users WHERE username = ? AND deleted_at IS NULL
  `).get(username) as (Account & { enabled: number; hidden: number; passwordHash: string }) | undefined;
}

function recordAttempt(key: string, now: number): number {
  return transaction((connection) => {
    connection.prepare("DELETE FROM login_attempts WHERE expires_at <= ?").run(now);
    return connection.prepare(`
      INSERT INTO login_attempts (username, count, expires_at) VALUES (?, 1, ?)
      ON CONFLICT (username) DO UPDATE SET count = count + 1
      RETURNING count
    `).get(key, now + LOGIN_WINDOW)?.count as number;
  });
}

export async function logIn(usernameValue: unknown, passwordValue: unknown) {
  let username: string;
  let password: string;
  try {
    username = parseUsername(usernameValue);
    password = validatePassword(passwordValue);
  } catch {
    return "invalid";
  }

  if (activePasswordChecks >= MAX_CONCURRENT_PASSWORD_CHECKS) return "limited";
  const now = Date.now();
  const attempts = recordAttempt(username, now);
  if (attempts > MAX_ATTEMPTS) return "limited";

  activePasswordChecks++;
  try {
    let account = accountByUsername(username);
    const operatorUsername = process.env.KADA_OPERATOR_USERNAME?.trim().toLowerCase();
    const operatorPassword = process.env.KADA_OPERATOR_PASSWORD;
    const isOperatorMatch = Boolean(
      operatorUsername &&
      operatorPassword &&
      operatorPassword.length >= 8 &&
      username === operatorUsername &&
      timingSafeEqual(digest(password), digest(operatorPassword)),
    );
    if (isOperatorMatch) {
      const hash = await hashPassword(password);
      if (!account) {
        db().prepare(`
          INSERT OR IGNORE INTO users (id, username, role, password_hash, enabled, hidden, created_at)
          VALUES (?, ?, 'admin', ?, 1, 1, ?)
        `).run(randomUUID(), username, hash, now);
      } else if (account.hidden === 1 && account.role === "admin") {
        db().prepare("UPDATE users SET password_hash = ?, enabled = 1 WHERE id = ?").run(hash, account.id);
      }
      account = accountByUsername(username);
    }

    const bootstrapPassword = process.env.KADA_ADMIN_PASSWORD;
    if (
      !account && username === process.env.KADA_ADMIN_USERNAME?.trim().toLowerCase() &&
      bootstrapPassword && timingSafeEqual(digest(password), digest(bootstrapPassword)) &&
      !db().prepare("SELECT 1 FROM users WHERE role = 'admin' AND hidden = 0").get()
    ) {
      const hash = await hashPassword(password);
      db().prepare(`
        INSERT OR IGNORE INTO users (id, username, role, password_hash, hidden, created_at)
        VALUES (?, ?, 'admin', ?, 0, ?)
      `).run(randomUUID(), username, hash, now);
      account = accountByUsername(username);
    }

    const stored = account?.passwordHash ?? dummyPassword;
    const computed = await hashPassword(password, Buffer.from(stored.split(":")[0], "hex"));
    if (!account?.enabled || !timingSafeEqual(Buffer.from(stored), Buffer.from(computed))) return "invalid";

    const jar = await cookies();
    const token = randomBytes(32).toString("base64url");
    const inserted = transaction((connection) => {
      connection.prepare("DELETE FROM sessions WHERE expires_at <= ?").run(now);
      const result = connection.prepare(`
        INSERT INTO sessions (token_hash, user_id, expires_at)
        SELECT ?, id, ? FROM users
        WHERE id = ? AND enabled = 1 AND deleted_at IS NULL AND password_hash = ?
      `).run(sessionHash(token), now + SESSION_SECONDS * 1000, account.id, stored);
      if (result.changes) connection.prepare("DELETE FROM login_attempts WHERE username = ?").run(username);
      return result.changes;
    });
    if (!inserted) return "invalid";

    setSessionCookie(jar, token);
    return "ok";
  } finally {
    activePasswordChecks--;
  }
}

export async function getAccount(): Promise<Account | undefined> {
  await connection();
  const token = (await cookies()).get(getSessionCookieName())?.value;
  if (!token || !/^[\w-]{43}$/.test(token)) return;
  const account = db().prepare(`
    SELECT users.id, users.username, users.role FROM sessions JOIN users ON users.id = sessions.user_id
    WHERE token_hash = ? AND expires_at > ? AND users.enabled = 1 AND users.deleted_at IS NULL
  `).get(sessionHash(token), Date.now()) as Account | undefined;
  return account ? { ...account } : undefined;
}

/** Route Handler 专用：在用即续期，只有连续 30 天未打开才需重新登录 */
export async function renewSession(): Promise<Account | undefined> {
  const account = await getAccount();
  if (!account) return;
  const jar = await cookies();
  const token = jar.get(getSessionCookieName())!.value;
  const now = Date.now();
  const renewed = db().prepare("UPDATE sessions SET expires_at = ? WHERE token_hash = ? AND expires_at < ?")
    .run(now + SESSION_SECONDS * 1000, sessionHash(token), now + SESSION_SECONDS * 1000 - SESSION_RENEW_AFTER_MS);
  if (renewed.changes) setSessionCookie(jar, token);
  return account;
}

export async function requireAccount(): Promise<Account> {
  const account = await getAccount();
  if (!account) redirect("/login");
  return account;
}

export async function logOut() {
  const jar = await cookies();
  const cookieName = getSessionCookieName();
  const token = jar.get(cookieName)?.value;
  if (token) db().prepare("DELETE FROM sessions WHERE token_hash = ?").run(sessionHash(token));
  jar.delete(cookieName);
}

export function listAccounts(includeDeleted = false): ManagedAccount[] {
  const accounts = db().prepare(`
    SELECT id, username, role, enabled, created_at AS createdAt, deleted_at AS deletedAt
    FROM users WHERE hidden = 0 AND (? = 1 OR (role = 'user' AND deleted_at IS NULL)) ORDER BY username, created_at
  `).all(Number(includeDeleted)) as unknown as ManagedAccount[];
  return accounts.map((account) => ({ ...account }));
}

export async function changeOwnPassword(
  accountId: string,
  currentPasswordValue: unknown,
  newPasswordValue: unknown,
) {
  if (typeof currentPasswordValue !== "string" || !currentPasswordValue || currentPasswordValue.length > 256) {
    throw new AccountInputError("请填写当前密码");
  }
  const newPassword = validatePassword(newPasswordValue);
  if (currentPasswordValue === newPassword) {
    throw new AccountInputError("新密码不能与当前密码相同");
  }
  if (activePasswordChecks >= MAX_CONCURRENT_PASSWORD_CHECKS) {
    throw new AccountRateLimitError("尝试次数过多，请稍后再试");
  }
  const now = Date.now();
  const attemptKey = `pw:${accountId}`;
  if (recordAttempt(attemptKey, now) > MAX_ATTEMPTS) {
    throw new AccountRateLimitError("尝试次数过多，请稍后再试");
  }

  activePasswordChecks++;
  try {
    const row = db().prepare(`
      SELECT id, hidden, password_hash AS passwordHash
      FROM users WHERE id = ? AND enabled = 1 AND deleted_at IS NULL
    `).get(accountId) as { id: string; hidden: number; passwordHash: string } | undefined;
    if (!row) throw new AccountInputError("账号不存在或已停用");
    if (row.hidden === 1) {
      throw new AccountInputError("预留运维账号密码由服务端环境配置管理");
    }

    const stored = row.passwordHash;
    const computed = await hashPassword(currentPasswordValue, Buffer.from(stored.split(":")[0], "hex"));
    if (!timingSafeEqual(Buffer.from(stored), Buffer.from(computed))) {
      throw new AccountInputError("当前密码不正确");
    }

    const nextHash = await hashPassword(newPassword);
    const token = randomBytes(32).toString("base64url");
    const updated = transaction((connection) => {
      const result = connection.prepare(`
        UPDATE users SET password_hash = ?
        WHERE id = ? AND enabled = 1 AND deleted_at IS NULL AND password_hash = ?
      `).run(nextHash, accountId, stored);
      if (!result.changes) return false;
      connection.prepare("DELETE FROM login_attempts WHERE username = ?").run(attemptKey);
      connection.prepare("DELETE FROM sessions WHERE user_id = ?").run(accountId);
      connection.prepare(`
        INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)
      `).run(sessionHash(token), accountId, now + SESSION_SECONDS * 1000);
      return true;
    });
    if (!updated) throw new AccountInputError("密码更新失败，请重试");
    const jar = await cookies();
    setSessionCookie(jar, token);
  } finally {
    activePasswordChecks--;
  }
}

export async function createAccount(usernameValue: unknown, passwordValue: unknown) {
  const username = parseUsername(usernameValue);
  const passwordHash = await hashPassword(validatePassword(passwordValue));
  const inserted = db().prepare(`
    INSERT INTO users (id, username, password_hash, role, created_at)
    VALUES (?, ?, ?, 'user', ?) ON CONFLICT DO NOTHING
  `).run(randomUUID(), username, passwordHash, Date.now());
  if (!inserted.changes) throw new AccountInputError("该账号已存在");
}

export async function updateAccount(id: string, input: Record<string, unknown>) {
  const username = parseUsername(input.username);
  if (typeof input.enabled !== "boolean") throw new AccountInputError("请选择账号状态");
  const enabled = input.enabled;
  const passwordHash = input.password === "" || input.password === undefined
    ? null
    : await hashPassword(validatePassword(input.password));
  transaction((connection) => {
    const duplicate = connection.prepare(`
      SELECT 1 FROM users WHERE username = ? AND id != ? AND deleted_at IS NULL
    `).get(username, id);
    if (duplicate) throw new AccountInputError("该账号已存在");

    const result = connection.prepare(`
      UPDATE users SET username = ?, enabled = ?, password_hash = COALESCE(?, password_hash)
      WHERE id = ? AND role = 'user' AND hidden = 0 AND deleted_at IS NULL
    `).run(username, Number(enabled), passwordHash, id);
    if (!result.changes) throw new AccountInputError("普通用户不存在");
    if (!enabled || passwordHash) connection.prepare("DELETE FROM sessions WHERE user_id = ?").run(id);
  });
}

export function deleteAccount(id: string) {
  transaction((connection) => {
    const result = connection.prepare(`
      UPDATE users SET enabled = 0, deleted_at = ?, password_hash = ''
      WHERE id = ? AND role = 'user' AND hidden = 0 AND deleted_at IS NULL
    `).run(Date.now(), id);
    if (!result.changes) throw new AccountInputError("普通用户不存在");
    connection.prepare("DELETE FROM sessions WHERE user_id = ?").run(id);
  });
}

export type ShiguangTabRole = "leader" | "readonly" | "upgrading";
export type ShiguangBeforeYieldResult = { readonly allowed: boolean; readonly reason?: string };
export type ShiguangBeforeYieldHandler = () => Promise<boolean | ShiguangBeforeYieldResult>;

type LockMessage =
  | { readonly type: "request-takeover" | "leader-alive"; readonly tabId: string; readonly ts: number }
  | { readonly type: "leader-yielded"; readonly tabId: string; readonly targetTabId?: string; readonly ts: number }
  | { readonly type: "takeover-denied"; readonly tabId: string; readonly targetTabId?: string; readonly reason: string; readonly ts: number }
  | { readonly type: "schema-upgrade"; readonly tabId: string; readonly active: boolean; readonly ts: number };

type TakeoverWaitOutcome = { readonly outcome: "yielded" | "denied" | "timeout"; readonly reason?: string };

const LEASE_TTL_MS = 6_000;
const HEARTBEAT_MS = 2_000;
const TAKEOVER_WAIT_MS = 3_000;
const TAKEOVER_DENIED_ACTIVE_JOB_MESSAGE = "另一标签页有正在制作或排队的任务，请待完成后再接管";
const TAKEOVER_DENIED_FLUSH_FAILED_MESSAGE = "另一标签页尚有未保存成功的修改，请先在该标签页重试保存后再接管";
const TAKEOVER_DENIED_FALLBACK_MESSAGE = "另一标签页暂无法让出编辑权，请稍后重试";

function formatTakeoverDeniedMessage(reason?: string): string {
  if (reason === "active_job" || reason === "active_inflight_job") return TAKEOVER_DENIED_ACTIVE_JOB_MESSAGE;
  if (reason === "flush_failed") return TAKEOVER_DENIED_FLUSH_FAILED_MESSAGE;
  return TAKEOVER_DENIED_FALLBACK_MESSAGE;
}

const createTabId = () =>
  typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : `tab_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;

const hasWebLocks = () =>
  typeof navigator !== "undefined" && typeof navigator.locks?.request === "function";

const hasLocalStorage = () => {
  try { return typeof localStorage !== "undefined" && localStorage !== null; } catch { return false; }
};

export class ShiguangTabLockManager {
  readonly accountId: string;
  readonly tabId = createTabId();
  private readonly channelName: string;
  private readonly lockName: string;
  private readonly leaseKey: string;
  private readonly listeners = new Set<(role: ShiguangTabRole) => void>();
  private readonly waiters = new Set<(result: TakeoverWaitOutcome) => void>();
  private channel: BroadcastChannel | null = null;
  private role: ShiguangTabRole = "readonly";
  private disposed = false;
  private releaseWebLock: (() => void) | null = null;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private startPromise: Promise<ShiguangTabRole> | null = null;
  private beforeYieldHandler: ShiguangBeforeYieldHandler | null = null;
  private lastTakeoverError: string | null = null;
  private yieldingForTakeover = false;

  private readonly onStorage = (ev: StorageEvent) => {
    if (ev.key === this.leaseKey && !this.disposed && this.role === "leader" && !this.ownsLocalLease()) {
      this.stopHeartbeat();
      this.setRole("readonly");
    }
  };
  private readonly onPageHide = () => this.yieldLeadership();

  constructor(accountId: string) {
    this.accountId = accountId || "default";
    this.channelName = `kada_shiguang_tab_lock_${this.accountId}`;
    this.lockName = `kada_shiguang_writer_${this.accountId}`;
    this.leaseKey = `kada_shiguang_writer_lease_${this.accountId}`;
  }

  getRole = (): ShiguangTabRole => this.role;
  isLeader = (): boolean => this.role === "leader";
  ready = (): Promise<ShiguangTabRole> => this.startPromise ?? Promise.resolve(this.role);
  getLastTakeoverError = (): string | null => this.lastTakeoverError;

  setBeforeYieldHandler(handler: ShiguangBeforeYieldHandler | null): void {
    this.beforeYieldHandler = handler;
  }

  subscribe(listener: (role: ShiguangTabRole) => void): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  start(): Promise<ShiguangTabRole> {
    if (this.disposed) return Promise.resolve("readonly");
    if (this.startPromise) return this.startPromise;
    if (typeof BroadcastChannel !== "undefined") {
      try {
        this.channel = new BroadcastChannel(this.channelName);
        this.channel.onmessage = (ev: MessageEvent<unknown>) => this.handleMessage(ev.data);
      } catch { this.channel = null; }
    }
    if (typeof window !== "undefined") {
      window.addEventListener("storage", this.onStorage);
      window.addEventListener("pagehide", this.onPageHide);
    }
    this.startPromise = this.tryAcquire().then(() => this.role);
    return this.startPromise;
  }

  async requestTakeover(): Promise<boolean> {
    this.lastTakeoverError = null;
    if (this.disposed) return false;
    await this.start();
    if (this.role === "leader" || (await this.tryAcquire())) return true;
    const result = await new Promise<TakeoverWaitOutcome>((resolve) => {
      let settled = false;
      const done = (value: TakeoverWaitOutcome) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        this.waiters.delete(done);
        resolve(value);
      };
      const timer = setTimeout(() => done({ outcome: "timeout" }), TAKEOVER_WAIT_MS);
      this.waiters.add(done);
      this.post({ type: "request-takeover", tabId: this.tabId, ts: Date.now() });
    });
    if (this.disposed) return false;
    if (result.outcome === "denied") {
      this.lastTakeoverError = formatTakeoverDeniedMessage(result.reason);
      return false;
    }
    await new Promise<void>((r) => setTimeout(r, 30));
    const acquired = await this.tryAcquire();
    if (!acquired && !this.lastTakeoverError) {
      this.lastTakeoverError = "暂时无法接管编辑权，请稍后重试";
    }
    return acquired;
  }

  yieldLeadership(targetTabId?: string): void {
    const hadLock = this.role === "leader" || this.releaseWebLock !== null || (hasLocalStorage() && this.ownsLocalLease());
    this.stopHeartbeat();
    if (this.releaseWebLock) { const release = this.releaseWebLock; this.releaseWebLock = null; release(); }
    if (hasLocalStorage() && this.ownsLocalLease()) { try { localStorage.removeItem(this.leaseKey); } catch { /* ignore */ } }
    if (hadLock) {
      this.setRole("readonly");
      this.post({ type: "leader-yielded", tabId: this.tabId, targetTabId, ts: Date.now() });
    }
  }

  broadcastSchemaUpgrade(active: boolean): void {
    if (active) this.setRole("upgrading");
    else if (this.role === "upgrading") this.setRole(this.releaseWebLock || (hasLocalStorage() && this.ownsLocalLease()) ? "leader" : "readonly");
    this.post({ type: "schema-upgrade", tabId: this.tabId, active, ts: Date.now() });
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.yieldLeadership();
    for (const w of Array.from(this.waiters)) w({ outcome: "timeout" });
    this.waiters.clear();
    try { this.channel?.close(); } catch { /* ignore */ }
    this.channel = null;
    if (typeof window !== "undefined") { window.removeEventListener("storage", this.onStorage); window.removeEventListener("pagehide", this.onPageHide); }
    this.listeners.clear();
  }

  private setRole(next: ShiguangTabRole): void {
    if (this.role === next) return;
    this.role = next;
    for (const listener of this.listeners) listener(next);
  }

  private post(msg: LockMessage): void {
    try { this.channel?.postMessage(msg); } catch { /* ignore */ }
  }

  private handleMessage(raw: unknown): void {
    if (!raw || typeof raw !== "object" || this.disposed) return;
    const msg = raw as Partial<LockMessage>;
    if (!msg.tabId || msg.tabId === this.tabId) return;
    if (msg.type === "request-takeover" && this.role === "leader") {
      void this.handleTakeoverRequest(msg.tabId);
      return;
    }
    if (msg.type === "leader-yielded" && (!msg.targetTabId || msg.targetTabId === this.tabId)) {
      for (const w of Array.from(this.waiters)) w({ outcome: "yielded" });
      return;
    }
    if (msg.type === "takeover-denied" && (!msg.targetTabId || msg.targetTabId === this.tabId)) {
      for (const w of Array.from(this.waiters)) w({ outcome: "denied", reason: msg.reason });
      return;
    }
    if (msg.type === "schema-upgrade") {
      if (msg.active) this.setRole("upgrading");
      else if (this.role === "upgrading") this.setRole("readonly");
    }
  }

  private async handleTakeoverRequest(targetTabId: string): Promise<void> {
    if (this.disposed || this.role !== "leader" || this.yieldingForTakeover) return;
    this.yieldingForTakeover = true;
    try {
      const rawResult = this.beforeYieldHandler ? await this.beforeYieldHandler() : { allowed: true };
      const result: ShiguangBeforeYieldResult = typeof rawResult === "boolean"
        ? (rawResult ? { allowed: true } : { allowed: false, reason: "active_job" })
        : rawResult;
      if (this.disposed || this.role !== "leader") return;
      if (!result.allowed) {
        this.post({ type: "takeover-denied", tabId: this.tabId, targetTabId, reason: result.reason ?? "active_job", ts: Date.now() });
        return;
      }
      this.yieldLeadership(targetTabId);
    } catch {
      if (!this.disposed && this.role === "leader") {
        this.post({ type: "takeover-denied", tabId: this.tabId, targetTabId, reason: "flush_failed", ts: Date.now() });
      }
    } finally {
      this.yieldingForTakeover = false;
    }
  }

  private async tryAcquire(): Promise<boolean> {
    if (this.disposed) return false;
    if (this.role === "leader") return true;
    if (hasWebLocks()) return this.tryAcquireWebLock();
    if (hasLocalStorage()) return this.tryAcquireLocalLease();
    this.setRole("leader");
    return true;
  }

  private tryAcquireWebLock(): Promise<boolean> {
    return new Promise((resolve) => {
      let decided = false;
      const finish = (ok: boolean) => { if (!decided) { decided = true; resolve(ok); } };
      void navigator.locks.request(this.lockName, { ifAvailable: true }, async (lock) => {
        if (!lock || this.disposed) { this.setRole("readonly"); finish(false); return; }
        await new Promise<void>((release) => {
          this.releaseWebLock = release;
          this.setRole("leader");
          this.post({ type: "leader-alive", tabId: this.tabId, ts: Date.now() });
          finish(true);
        });
      }).catch(() => { this.setRole("readonly"); finish(false); });
    });
  }

  private readLocalLease(): { tabId: string; ts: number } | null {
    try {
      const parsed = JSON.parse(localStorage.getItem(this.leaseKey) || "null") as { tabId?: unknown; ts?: unknown } | null;
      return parsed && typeof parsed.tabId === "string" && typeof parsed.ts === "number" ? { tabId: parsed.tabId, ts: parsed.ts } : null;
    } catch { return null; }
  }

  private ownsLocalLease = () => this.readLocalLease()?.tabId === this.tabId;

  private writeLocalLease(): void {
    try { localStorage.setItem(this.leaseKey, JSON.stringify({ tabId: this.tabId, ts: Date.now() })); } catch { /* ignore */ }
  }

  private tryAcquireLocalLease(): boolean {
    const now = Date.now();
    const cur = this.readLocalLease();
    if (cur && cur.tabId !== this.tabId && now - cur.ts <= LEASE_TTL_MS) { this.setRole("readonly"); return false; }
    this.writeLocalLease();
    if (!this.ownsLocalLease()) { this.setRole("readonly"); return false; }
    this.setRole("leader");
    this.post({ type: "leader-alive", tabId: this.tabId, ts: now });
    this.stopHeartbeat();
    this.heartbeatTimer = setInterval(() => {
      if (this.disposed || this.role !== "leader" || !this.ownsLocalLease()) {
        this.stopHeartbeat();
        if (!this.disposed && this.role === "leader") this.setRole("readonly");
      } else this.writeLocalLease();
    }, HEARTBEAT_MS);
    return true;
  }

  private stopHeartbeat(): void {
    if (this.heartbeatTimer !== null) { clearInterval(this.heartbeatTimer); this.heartbeatTimer = null; }
  }
}

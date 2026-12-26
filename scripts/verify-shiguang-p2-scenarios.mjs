#!/usr/bin/env node
/**
 * Standalone, deterministic, zero-external-dependency verification harness for the
 * 11 high-risk Shiguang v2 redesign scenarios (S1..S11).
 *
 * Loads the real repository TypeScript modules from src/ via Node v26
 * module.registerHooks + stripTypeScriptTypes(..., { mode: "transform" })
 * against faithful in-memory browser shims (IndexedDB, Blob/fetch, BroadcastChannel,
 * localStorage, navigator.locks). No src/ logic is mocked.
 *
 * Run: node scripts/verify-shiguang-p2-scenarios.mjs
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import { registerHooks, stripTypeScriptTypes } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, "..");
const SRC_ROOT = path.join(REPO_ROOT, "src");

/* -------------------------------------------------------------------------- */
/* 1. Zero-dependency TypeScript ESM loader for real src/ modules              */
/* -------------------------------------------------------------------------- */

const VIRTUAL_EXTERNALS = new Map([
  [
    "react",
    `
export function useEffect() {}
export function useState(init) { return [typeof init === "function" ? init() : init, () => {}]; }
export function useSyncExternalStore(_sub, getSnap) { return getSnap(); }
export default {};
`,
  ],
  [
    "image-size",
    `
export function imageSize() { throw new Error("image-size stub called unexpectedly"); }
export default imageSize;
`,
  ],
  [
    "jszip",
    `
export default class JSZip { constructor() { throw new Error("JSZip stub called unexpectedly"); } }
`,
  ],
  [
    "sonner",
    `
export const toast = { success() {}, error() {}, info() {}, warning() {} };
`,
  ],
]);

function resolveTsCandidate(basePath) {
  const candidates = [
    basePath,
    `${basePath}.ts`,
    `${basePath}.tsx`,
    path.join(basePath, "index.ts"),
    path.join(basePath, "index.tsx"),
  ];
  for (const candidate of candidates) {
    try {
      if (fs.statSync(candidate).isFile()) return candidate;
    } catch {
      // continue
    }
  }
  return null;
}

/**
 * Node v26.15 stripTypeScriptTypes supports mode: "strip" (not "transform"), so
 * constructor parameter properties like `constructor(readonly requestId: string)`
 * must be lowered to explicit assignments (after `super(...)` in subclasses) first.
 */
function lowerConstructorParamProperties(source) {
  return source.replace(/\bconstructor\s*\(([^]*?)\)\s*\{/g, (full, paramsRaw) => {
    // Only inspect top-level parameter list (depth 0 across braces/parens/angles/brackets).
    const loweredParams = [];
    const propNames = [];
    let start = 0;
    let depth = 0;
    const parts = [];
    for (let i = 0; i < paramsRaw.length; i += 1) {
      const ch = paramsRaw[i];
      if (ch === "{" || ch === "(" || ch === "[" || ch === "<") depth += 1;
      else if (ch === "}" || ch === ")" || ch === "]" || ch === ">") depth = Math.max(0, depth - 1);
      else if (ch === "," && depth === 0) {
        parts.push(paramsRaw.slice(start, i));
        start = i + 1;
      }
    }
    parts.push(paramsRaw.slice(start));

    for (const part of parts) {
      const m = part.match(/^(\s*)(?:(?:public|private|protected)\s+)?readonly\s+([A-Za-z_$][\w$]*)([^]*)$/)
        ?? part.match(/^(\s*)(?:public|private|protected)\s+(?:readonly\s+)?([A-Za-z_$][\w$]*)([^]*)$/);
      if (m) {
        propNames.push(m[2]);
        loweredParams.push(`${m[1]}${m[2]}${m[3]}`);
      } else {
        loweredParams.push(part);
      }
    }
    if (propNames.length === 0) return full;
    return `constructor(${loweredParams.join(",")}) { /*__PARAM_PROPS:${propNames.join(",")}__*/`;
  }).replace(/\/\*__PARAM_PROPS:([^*]+)__\*\/(\s*super\s*\([^;]*?\)\s*;)?/g, (_m, names, superStmt) => {
    const assigns = names
      .split(",")
      .map((n) => `this.${n} = ${n};`)
      .join(" ");
    if (superStmt) {
      return `${superStmt} ${assigns}`;
    }
    return ` ${assigns}`;
  });
}

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (VIRTUAL_EXTERNALS.has(specifier)) {
      return { url: `virtual-ext:${specifier}`, shortCircuit: true };
    }
    if (specifier.startsWith("@/")) {
      const target = resolveTsCandidate(path.join(SRC_ROOT, specifier.slice(2)));
      if (target) {
        return { url: pathToFileURL(target).href, shortCircuit: true };
      }
      throw new Error(`Cannot resolve alias "${specifier}" from "${context.parentURL ?? "<root>"}"`);
    }
    if ((specifier.startsWith("./") || specifier.startsWith("../")) && context.parentURL?.startsWith("file:")) {
      const parentDir = path.dirname(fileURLToPath(context.parentURL));
      const target = resolveTsCandidate(path.resolve(parentDir, specifier));
      if (target) {
        return { url: pathToFileURL(target).href, shortCircuit: true };
      }
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url.startsWith("virtual-ext:")) {
      const pkg = url.slice("virtual-ext:".length);
      return { format: "module", source: VIRTUAL_EXTERNALS.get(pkg), shortCircuit: true };
    }
    if (url.startsWith("file:") && (url.endsWith(".ts") || url.endsWith(".tsx"))) {
      const filePath = fileURLToPath(url);
      const raw = fs.readFileSync(filePath, "utf8");
      const lowered = lowerConstructorParamProperties(raw);
      const transformed = stripTypeScriptTypes(lowered, {
        mode: "strip",
        sourceUrl: url,
      });
      return { format: "module", source: transformed, shortCircuit: true };
    }
    return nextLoad(url, context);
  },
});

/* -------------------------------------------------------------------------- */
/* 2. Faithful in-memory browser shims                                         */
/* -------------------------------------------------------------------------- */

function cloneValue(value) {
  if (value === undefined || value === null || typeof value !== "object") return value;
  if (value instanceof Blob) return value;
  if (value instanceof Date) return new Date(value.getTime());
  if (ArrayBuffer.isView(value)) return value.slice(0);
  if (value instanceof ArrayBuffer) return value.slice(0);
  if (Array.isArray(value)) return value.map(cloneValue);
  const out = {};
  for (const key of Object.keys(value)) {
    out[key] = cloneValue(value[key]);
  }
  return out;
}

function getKeyPathValue(record, keyPath) {
  if (!record || typeof record !== "object") return undefined;
  const parts = Array.isArray(keyPath) ? keyPath : String(keyPath).split(".");
  let cur = record;
  for (const part of parts) {
    if (cur === null || cur === undefined || typeof cur !== "object") return undefined;
    cur = cur[part];
  }
  return cur;
}

function createDomError(name, message) {
  const err = new Error(message || name);
  err.name = name;
  return err;
}

const idbDatabases = new Map(); // dbName -> { version, stores: Map<storeName, { keyPath, indexes: Map<idxName, keyPath>, data: Map<any, any> }> }
const idbHooks = {
  /** Optional hook: (dbName, storeName, value) => void; throw to inject transient IDB write failure. */
  onPut: null,
};

function makeStoreNames(storesMap) {
  const list = () => Array.from(storesMap.keys());
  return {
    get length() {
      return storesMap.size;
    },
    contains(name) {
      return storesMap.has(name);
    },
    item(i) {
      return list()[i] ?? null;
    },
    [Symbol.iterator]() {
      return storesMap.keys();
    },
  };
}

function createMockIdbRequest(source = null) {
  return {
    source,
    result: undefined,
    error: null,
    readyState: "pending",
    onsuccess: null,
    onerror: null,
  };
}

function createMockTransaction(dbRecord, storeNames, mode) {
  const allowed = new Set(Array.isArray(storeNames) ? storeNames : [storeNames]);
  for (const name of allowed) {
    if (!dbRecord.stores.has(name)) {
      throw createDomError("NotFoundError", `Object store "${name}" not found`);
    }
  }

  // Snapshot for faithful rollback on abort / error.
  const snapshots = mode === "readwrite" ? new Map() : null;
  if (snapshots) {
    for (const name of allowed) {
      const store = dbRecord.stores.get(name);
      snapshots.set(name, new Map(store.data));
    }
  }

  let aborted = false;
  let finished = false;
  let pendingOps = 0;
  let closeScheduled = false;
  let lastError = null;

  const rollback = () => {
    if (!snapshots) return;
    for (const [name, snap] of snapshots) {
      dbRecord.stores.get(name).data = snap;
    }
  };

  const finishTx = (kind, err) => {
    if (finished) return;
    finished = true;
    if (kind === "abort" || kind === "error") {
      rollback();
      tx.error = err ?? lastError ?? createDomError("AbortError", "Transaction aborted");
      queueMicrotask(() => {
        if (kind === "error") tx.onerror?.({ target: tx });
        tx.onabort?.({ target: tx });
      });
    } else {
      queueMicrotask(() => {
        tx.oncomplete?.({ target: tx });
      });
    }
  };

  const maybeComplete = () => {
    if (aborted || finished || pendingOps > 0 || closeScheduled) return;
    closeScheduled = true;
    queueMicrotask(() => {
      closeScheduled = false;
      if (aborted || finished || pendingOps > 0) return;
      finishTx("complete");
    });
  };

  const runOp = (storeName, fn, source) => {
    if (aborted || finished) {
      throw createDomError("InvalidStateError", "Transaction is no longer active");
    }
    const req = createMockIdbRequest(source);
    pendingOps += 1;
    queueMicrotask(() => {
      pendingOps -= 1;
      if (aborted || finished) {
        req.readyState = "done";
        req.error = createDomError("AbortError", "Transaction aborted");
        req.onerror?.({ target: req });
        return;
      }
      try {
        const res = fn(dbRecord.stores.get(storeName));
        req.readyState = "done";
        req.result = res;
        req.onsuccess?.({ target: req });
      } catch (err) {
        lastError = err instanceof Error ? err : createDomError("UnknownError", String(err));
        req.readyState = "done";
        req.error = lastError;
        req.onerror?.({ target: req });
        if (!aborted && !finished) {
          aborted = true;
          finishTx("error", lastError);
        }
        return;
      }
      maybeComplete();
    });
    return req;
  };

  const matchQuery = (keyVal, query) => {
    if (query === undefined) return true;
    return Object.is(keyVal, query);
  };

  const tx = {
    mode,
    error: null,
    oncomplete: null,
    onerror: null,
    onabort: null,
    abort() {
      if (aborted || finished) return;
      aborted = true;
      finishTx("abort", createDomError("AbortError", "Transaction aborted by caller"));
    },
    objectStore(name) {
      if (!allowed.has(name)) {
        throw createDomError("NotFoundError", `Object store "${name}" not in transaction`);
      }
      const ensureWrite = () => {
        if (mode !== "readwrite") {
          throw createDomError("ReadOnlyError", `Store "${name}" is readonly in this transaction`);
        }
      };
      const storeApi = {
        name,
        get(key) {
          return runOp(name, (st) => (st.data.has(key) ? cloneValue(st.data.get(key)) : undefined), storeApi);
        },
        getAll(query) {
          return runOp(
            name,
            (st) => {
              const out = [];
              for (const [k, v] of st.data) {
                if (matchQuery(k, query)) out.push(cloneValue(v));
              }
              return out;
            },
            storeApi,
          );
        },
        getAllKeys(query) {
          return runOp(
            name,
            (st) => {
              const out = [];
              for (const k of st.data.keys()) {
                if (matchQuery(k, query)) out.push(k);
              }
              return out;
            },
            storeApi,
          );
        },
        count(query) {
          return runOp(
            name,
            (st) => {
              if (query === undefined) return st.data.size;
              let n = 0;
              for (const k of st.data.keys()) {
                if (matchQuery(k, query)) n += 1;
              }
              return n;
            },
            storeApi,
          );
        },
        put(value, explicitKey) {
          ensureWrite();
          const cloned = cloneValue(value);
          return runOp(
            name,
            (st) => {
              if (idbHooks.onPut) {
                idbHooks.onPut(dbRecord.name, name, cloned);
              }
              const key = st.keyPath != null ? getKeyPathValue(cloned, st.keyPath) : explicitKey;
              if (key === undefined) {
                throw createDomError("DataError", `Missing key for store "${name}"`);
              }
              st.data.set(key, cloned);
              return key;
            },
            storeApi,
          );
        },
        delete(key) {
          ensureWrite();
          return runOp(
            name,
            (st) => {
              st.data.delete(key);
              return undefined;
            },
            storeApi,
          );
        },
        clear() {
          ensureWrite();
          return runOp(
            name,
            (st) => {
              st.data.clear();
              return undefined;
            },
            storeApi,
          );
        },
        index(indexName) {
          const def = dbRecord.stores.get(name);
          if (!def.indexes.has(indexName)) {
            throw createDomError("NotFoundError", `Index "${indexName}" not found on "${name}"`);
          }
          const idxKeyPath = def.indexes.get(indexName);
          const idxApi = {
            name: indexName,
            getAll(query) {
              return runOp(
                name,
                (st) => {
                  const out = [];
                  for (const v of st.data.values()) {
                    const iv = getKeyPathValue(v, idxKeyPath);
                    if (matchQuery(iv, query)) out.push(cloneValue(v));
                  }
                  return out;
                },
                idxApi,
              );
            },
            getAllKeys(query) {
              return runOp(
                name,
                (st) => {
                  const out = [];
                  for (const [k, v] of st.data) {
                    const iv = getKeyPathValue(v, idxKeyPath);
                    if (matchQuery(iv, query)) out.push(k);
                  }
                  return out;
                },
                idxApi,
              );
            },
          };
          return idxApi;
        },
      };
      return storeApi;
    },
  };

  // Allow idle read/write transactions to complete if callers issue no requests.
  queueMicrotask(() => maybeComplete());
  return tx;
}

function createMockDatabase(dbRecord) {
  let closed = false;
  const db = {
    name: dbRecord.name,
    get version() {
      return dbRecord.version;
    },
    objectStoreNames: makeStoreNames(dbRecord.stores),
    onversionchange: null,
    onclose: null,
    createObjectStore(name, options) {
      if (dbRecord.stores.has(name)) {
        throw createDomError("ConstraintError", `Object store "${name}" already exists`);
      }
      const storeDef = {
        keyPath: options?.keyPath ?? null,
        indexes: new Map(),
        data: new Map(),
      };
      dbRecord.stores.set(name, storeDef);
      const builder = {
        name,
        createIndex(indexName, keyPath) {
          storeDef.indexes.set(indexName, keyPath);
          return builder;
        },
      };
      return builder;
    },
    transaction(storeNames, mode = "readonly") {
      if (closed) throw createDomError("InvalidStateError", "Database connection is closed");
      return createMockTransaction(dbRecord, storeNames, mode);
    },
    close() {
      if (closed) return;
      closed = true;
      db.onclose?.({ target: db });
    },
  };
  return db;
}

globalThis.indexedDB = {
  open(name, requestedVersion = 1) {
    const req = createMockIdbRequest(null);
    req.onupgradeneeded = null;
    req.onblocked = null;
    queueMicrotask(() => {
      let rec = idbDatabases.get(name);
      const isNew = !rec;
      if (isNew) {
        rec = { name, version: 0, stores: new Map() };
        idbDatabases.set(name, rec);
      }
      const db = createMockDatabase(rec);
      req.result = db;
      try {
        if (isNew || requestedVersion > rec.version) {
          const oldVersion = rec.version;
          rec.version = requestedVersion;
          req.onupgradeneeded?.({ target: req, oldVersion, newVersion: requestedVersion });
        }
        req.readyState = "done";
        req.onsuccess?.({ target: req });
      } catch (err) {
        req.readyState = "done";
        req.error = err instanceof Error ? err : createDomError("UnknownError", String(err));
        req.onerror?.({ target: req });
      }
    });
    return req;
  },
  deleteDatabase(name) {
    const req = createMockIdbRequest(null);
    queueMicrotask(() => {
      idbDatabases.delete(name);
      req.readyState = "done";
      req.result = undefined;
      req.onsuccess?.({ target: req });
    });
    return req;
  },
};

/* --- Blob ObjectURL registry + fetch(blob:) --- */
let nextBlobSeq = 0;
const liveBlobRegistry = new Map();
const revokedBlobUrls = new Set();

URL.createObjectURL = (blob) => {
  nextBlobSeq += 1;
  const url = `blob:http://localhost/mock-${nextBlobSeq}`;
  liveBlobRegistry.set(url, blob);
  revokedBlobUrls.delete(url);
  return url;
};

URL.revokeObjectURL = (url) => {
  if (typeof url === "string" && liveBlobRegistry.has(url)) {
    liveBlobRegistry.delete(url);
    revokedBlobUrls.add(url);
  }
};

globalThis.fetch = async (input) => {
  const url = typeof input === "string" ? input : String(input);
  if (url.startsWith("blob:")) {
    const blob = liveBlobRegistry.get(url);
    if (!blob) {
      throw new TypeError(`Failed to fetch blob URL (${revokedBlobUrls.has(url) ? "revoked" : "missing"}): ${url}`);
    }
    return new Response(blob, {
      status: 200,
      headers: { "Content-Type": blob.type || "application/octet-stream" },
    });
  }
  throw new TypeError(`Network fetch blocked in deterministic test harness: ${url}`);
};

/* --- BroadcastChannel --- */
const bcChannels = new Map();

class MockBroadcastChannel {
  constructor(name) {
    this.name = name;
    this.onmessage = null;
    this.closed = false;
    let set = bcChannels.get(name);
    if (!set) {
      set = new Set();
      bcChannels.set(name, set);
    }
    set.add(this);
  }
  postMessage(data) {
    if (this.closed) return;
    const peers = bcChannels.get(this.name);
    if (!peers) return;
    const payload = cloneValue(data);
    for (const peer of Array.from(peers)) {
      if (peer === this || peer.closed) continue;
      queueMicrotask(() => {
        if (!peer.closed) {
          peer.onmessage?.({ data: cloneValue(payload) });
        }
      });
    }
  }
  close() {
    if (this.closed) return;
    this.closed = true;
    bcChannels.get(this.name)?.delete(this);
  }
}

globalThis.BroadcastChannel = MockBroadcastChannel;

/* --- localStorage --- */
const lsData = new Map();
globalThis.localStorage = {
  get length() {
    return lsData.size;
  },
  key(i) {
    return Array.from(lsData.keys())[i] ?? null;
  },
  getItem(k) {
    return lsData.has(String(k)) ? lsData.get(String(k)) : null;
  },
  setItem(k, v) {
    lsData.set(String(k), String(v));
  },
  removeItem(k) {
    lsData.delete(String(k));
  },
  clear() {
    lsData.clear();
  },
};

/* --- navigator.locks (supporting { ifAvailable: true }) --- */
const lockStates = new Map();

const mockLocks = {
  async request(name, optionsOrCallback, maybeCallback) {
    const options = typeof optionsOrCallback === "function" ? {} : (optionsOrCallback ?? {});
    const callback = typeof optionsOrCallback === "function" ? optionsOrCallback : maybeCallback;
    let state = lockStates.get(name);
    if (!state) {
      state = { held: false, waiters: [] };
      lockStates.set(name, state);
    }
    if (options.ifAvailable && state.held) {
      return Promise.resolve().then(() => callback(null));
    }
    if (state.held) {
      await new Promise((resolve) => state.waiters.push(resolve));
    }
    state.held = true;
    try {
      return await callback({ name, mode: options.mode ?? "exclusive" });
    } finally {
      state.held = false;
      const next = state.waiters.shift();
      if (next) next();
    }
  },
};

const existingNav = globalThis.navigator ?? {};
try {
  Object.defineProperty(existingNav, "locks", { value: mockLocks, configurable: true });
} catch {
  Object.defineProperty(globalThis, "navigator", {
    value: { ...existingNav, locks: mockLocks },
    configurable: true,
  });
}

/* -------------------------------------------------------------------------- */
/* 3. Import REAL repository modules                                           */
/* -------------------------------------------------------------------------- */

const catalogMod = await import("@/data/shiguang-catalog");
const imageMemoryMod = await import("@/lib/image-memory");
const idbBlobsMod = await import("@/lib/shiguang-idb-blobs");
const idbJobsMod = await import("@/lib/shiguang-idb-jobs");
const idbMod = await import("@/lib/shiguang-idb");
const tabLockMod = await import("@/lib/shiguang-tab-lock");
const orderStoreMod = await import("@/lib/shiguang-order-store");
const routeMod = await import("@/lib/shiguang-route");
const autoRunnerMod = await import("@/lib/shiguang-auto-runner");
const orderActionsMod = await import("@/lib/shiguang-order-actions");
const taskQueueMod = await import("@/lib/shiguang-task-queue");

const { createInitialShiguangOrder, SHIGUANG_ORDER_SCHEMA_VERSION } = catalogMod;
const {
  ensureOwnedManagedBlob,
  getManagedBlobEntry,
  registerManagedBlob,
  releaseManagedBlobById,
  setCachedFullResUrl,
  clearFullResCache,
} = imageMemoryMod;
const {
  DB_PREFIX,
  META_STORE,
  PROJECTS_STORE,
  SUMMARIES_STORE,
  BLOBS_STORE,
  ShiguangProjectDeletedError,
  idbReq,
  openShiguangDb,
  waitTx,
} = idbBlobsMod;
const { putShiguangJob, getShiguangJob, listShiguangJobs, markInflightJobsInterrupted } = idbJobsMod;
const {
  checkShiguangRetentionPressure,
  duplicateShiguangProject,
  ensureShiguangMigration,
  listShiguangProjects,
  listShiguangTombstones,
  loadShiguangProject,
  resetShiguangDbConnectionsForTest,
  saveShiguangProject,
} = idbMod;
const { ShiguangTabLockManager } = tabLockMod;
const { ShiguangOrderStore, disposeShiguangOrderStore } = orderStoreMod;
const {
  buildKadaWorkspaceUrl,
  createNavSeqGuard,
  getNavigationHistoryMode,
  parseShiguangRouteFromSearch,
  parseWorkspaceFromSearch,
} = routeMod;
const { compareQcOutcomes } = autoRunnerMod;
const {
  ShiguangFigureResultUnknown,
  ShiguangPostProcessError,
  ShiguangUpstreamResultUnknownError,
} = orderActionsMod;
const { getShiguangTaskQueue, disposeShiguangTaskQueue } = taskQueueMod;

/* -------------------------------------------------------------------------- */
/* 4. Helpers                                                                  */
/* -------------------------------------------------------------------------- */

function makeVersion(id, displayUrl, overrides = {}) {
  return {
    id,
    rawCutoutUrl: overrides.rawCutoutUrl ?? displayUrl,
    displayCutoutUrl: displayUrl,
    source: overrides.source ?? "ai-outside",
    label: overrides.label ?? `版本 ${id}`,
    createdAt: overrides.createdAt ?? Date.now(),
    figureSource: overrides.figureSource ?? "ai",
    mirror: overrides.mirror ?? false,
    defaultEyesOut: overrides.defaultEyesOut ?? { u: 0.42, v: 0.19 },
  };
}

function makeManagedBlobUrl(label, type = "image/png") {
  const blob = new Blob([`BLOB_${label}`], { type });
  const url = registerManagedBlob(blob);
  const entry = getManagedBlobEntry(url);
  assert.ok(entry, `Expected managed blob entry for ${label}`);
  return { url, id: entry.id, blob };
}

async function readStoreAllKeys(accountId, storeName) {
  const db = await openShiguangDb(accountId);
  const keys = await idbReq(db.transaction(storeName, "readonly").objectStore(storeName).getAllKeys());
  return Array.isArray(keys) ? keys : [];
}

async function readStoreValue(accountId, storeName, key) {
  const db = await openShiguangDb(accountId);
  return idbReq(db.transaction(storeName, "readonly").objectStore(storeName).get(key));
}

async function waitTicks(ms = 30) {
  await new Promise((r) => setTimeout(r, ms));
}

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function withStore(accountId, fn, options) {
  const store = new ShiguangOrderStore(accountId, options);
  try {
    await store.hydrate();
    return await fn(store);
  } finally {
    store.dispose();
  }
}

/* -------------------------------------------------------------------------- */
/* 5. The 11 Mandatory Behavioral Scenarios                                    */
/* -------------------------------------------------------------------------- */

const scenarios = [
  {
    id: "S1",
    name: "旧快照晚到 (Stale Snapshot Late Arrival)",
    async run() {
      const accountId = "acc_s1";
      const projectId = "sg_s1_p1";
      const v1Url = "data:image/png;base64,V1_CUTOUT";
      const v2Url = "data:image/png;base64,V2_CUTOUT";
      const v1Thumb = "data:image/jpeg;base64,V1THUMB";
      const v2Thumb = "data:image/jpeg;base64,V2THUMB";
      const staleThumb = "data:image/jpeg;base64,STALE_THUMB";

      await withStore(accountId, async (store) => {
        const orderP1 = {
          ...createInitialShiguangOrder("01", projectId),
          orderRevision: 1,
          inputRevision: 1,
          mainPhotoUrl: "data:image/jpeg;base64,MAIN_P1",
          cutoutDataUrl: v1Url,
          activeCutoutVersionId: "v1",
          cutoutVersions: [makeVersion("v1", v1Url)],
        };
        await store.registerNewOrder(orderP1, { immediate: true, previewThumbUrl: v1Thumb });

        const v2 = makeVersion("v2", v2Url, { mirror: true });
        const bgCommit = await store.commitCutoutVersion(projectId, v2, {
          expectedInputRevision: 1,
          autoSelectIfMatching: true,
          previewThumbUrl: v2Thumb,
          thumbOrderRevision: 2,
        });
        assert.equal(bgCommit.applied, true);
        assert.equal(bgCommit.autoSelected, true);
        assert.equal(bgCommit.order.orderRevision, 2);
        assert.equal(bgCommit.order.activeCutoutVersionId, "v2");

        // Stale editor patch arrives claiming expectedOrderRevision: 1 trying to revert to V1
        const stalePatch = await store.commitPatch(projectId, {
          source: "user",
          expectedOrderRevision: 1,
          previewThumbUrl: staleThumb,
          thumbOrderRevision: 1,
          apply: () => ({ activeCutoutVersionId: "v1", cutoutDataUrl: v1Url }),
        });
        assert.equal(stalePatch.applied, false);
        assert.equal(stalePatch.reason, "stale_revision");
        assert.equal(stalePatch.order.activeCutoutVersionId, "v2");
        assert.equal(stalePatch.order.cutoutDataUrl, v2Url);

        // Accepted rev-3 edit carrying a stale thumbnail (thumbOrderRevision: 1 < 3) must NOT overwrite V2 thumbnail
        const namePatch = await store.commitPatch(projectId, {
          source: "user",
          immediate: true,
          previewThumbUrl: staleThumb,
          thumbOrderRevision: 1,
          apply: () => ({ customerName: "王小姐" }),
        });
        assert.equal(namePatch.applied, true);
        assert.equal(namePatch.order.orderRevision, 3);

        await store.flushAll();

        // Check in-memory state
        const memOrder = store.getCachedOrder(projectId);
        assert.equal(memOrder.activeCutoutVersionId, "v2");
        assert.equal(memOrder.cutoutDataUrl, v2Url);

        // Check persisted IDB state & summary thumbnail
        const loaded = await loadShiguangProject(accountId, projectId);
        assert.ok(loaded);
        assert.equal(loaded.activeCutoutVersionId, "v2");
        assert.equal(loaded.cutoutDataUrl, v2Url);
        assert.equal(loaded.customerName, "王小姐");

        const summaries = await listShiguangProjects(accountId);
        const sum = summaries.find((s) => s.projectId === projectId);
        assert.ok(sum);
        assert.equal(sum.previewThumbUrl, v2Thumb);
      });
    },
  },
  {
    id: "S2",
    name: "快速切单竞态 (Rapid A→B Order Switch Race)",
    async run() {
      const accountId = "acc_s2";
      const guard = createNavSeqGuard();
      const loadA = deferred();
      const loadB = deferred();
      const applied = [];

      const seq1 = guard.next();
      const taskA = loadA.promise.then((val) => {
        if (guard.isLatest(seq1)) applied.push(val);
        return guard.isLatest(seq1);
      });

      const seq2 = guard.next();
      const taskB = loadB.promise.then((val) => {
        if (guard.isLatest(seq2)) applied.push(val);
        return guard.isLatest(seq2);
      });

      // Resolve B first, then A later
      loadB.resolve("ORDER_B");
      const bAccepted = await taskB;
      loadA.resolve("ORDER_A");
      const aAccepted = await taskA;

      assert.equal(bAccepted, true);
      assert.equal(aAccepted, false);
      assert.equal(guard.isLatest(seq2), true);
      assert.equal(guard.isLatest(seq1), false);
      assert.deepEqual(applied, ["ORDER_B"]);

      // Verify store.openProject isolates order A and order B without cross-contamination
      const orderA = {
        ...createInitialShiguangOrder("01", "sg_s2_a"),
        customerName: "客户A",
        mainPhotoUrl: "data:image/jpeg;base64,PHOTO_A",
        cutoutDataUrl: "data:image/png;base64,CUT_A",
      };
      const orderB = {
        ...createInitialShiguangOrder("09", "sg_s2_b"),
        customerName: "客户B",
        mainPhotoUrl: "data:image/jpeg;base64,PHOTO_B",
        cutoutDataUrl: "data:image/png;base64,CUT_B",
      };
      await saveShiguangProject(accountId, orderA, "");
      await saveShiguangProject(accountId, orderB, "");

      await withStore(accountId, async (store) => {
        const [openedA, openedB] = await Promise.all([
          store.openProject("sg_s2_a"),
          store.openProject("sg_s2_b"),
        ]);
        assert.ok(openedA && openedB);
        assert.equal(openedA.projectId, "sg_s2_a");
        assert.equal(openedA.customerName, "客户A");
        assert.equal(openedA.mainPhotoUrl, "data:image/jpeg;base64,PHOTO_A");
        assert.equal(openedA.cutoutDataUrl, "data:image/png;base64,CUT_A");
        assert.equal(openedB.projectId, "sg_s2_b");
        assert.equal(openedB.customerName, "客户B");
        assert.equal(openedB.mainPhotoUrl, "data:image/jpeg;base64,PHOTO_B");
        assert.equal(openedB.cutoutDataUrl, "data:image/png;base64,CUT_B");
      });
    },
  },
  {
    id: "S3",
    name: "生成中途换原片 (Photo Replaced Mid-Generation)",
    async run() {
      const accountId = "acc_s3";
      const projectId = "sg_s3_p3";
      const v1Url = "data:image/png;base64,P3_V1";
      const vNewUrl = "data:image/png;base64,P3_NEW_CANDIDATE";

      await withStore(accountId, async (store) => {
        const orderP3 = {
          ...createInitialShiguangOrder("01", projectId),
          inputRevision: 1,
          orderRevision: 1,
          mainPhotoUrl: "data:image/jpeg;base64,OLD_PHOTO",
          cutoutDataUrl: v1Url,
          activeCutoutVersionId: "v1",
          cutoutVersions: [makeVersion("v1", v1Url)],
        };
        await store.registerNewOrder(orderP3, { immediate: true });

        // Changing non-figure field (customerName) must NOT increment inputRevision
        const nameRes = await store.commitPatch(projectId, {
          source: "user",
          apply: () => ({ customerName: "李女士" }),
        });
        assert.equal(nameRes.applied, true);
        assert.equal(nameRes.order.inputRevision, 1);
        assert.equal(nameRes.order.orderRevision, 2);

        // Replacing mainPhotoUrl MUST increment inputRevision to 2
        const photoRes = await store.commitPatch(projectId, {
          source: "user",
          apply: () => ({ mainPhotoUrl: "data:image/jpeg;base64,NEW_PHOTO" }),
        });
        assert.equal(photoRes.applied, true);
        assert.equal(photoRes.order.inputRevision, 2);
        assert.equal(photoRes.order.orderRevision, 3);

        // In-flight figure job from inputRevision 1 completes late
        const lateVer = makeVersion("v_stale_gen", vNewUrl, { label: "旧原片生成候选" });
        const commitRes = await store.commitCutoutVersion(projectId, lateVer, {
          expectedInputRevision: 1,
          autoSelectIfMatching: true,
        });
        assert.equal(commitRes.applied, true);
        assert.equal(commitRes.autoSelected, false);
        assert.equal(commitRes.order.activeCutoutVersionId, "v1");
        assert.equal(commitRes.order.cutoutDataUrl, v1Url);
        assert.ok(commitRes.order.cutoutVersions.some((v) => v.id === "v_stale_gen"));

        const loaded = await loadShiguangProject(accountId, projectId);
        assert.ok(loaded);
        assert.equal(loaded.activeCutoutVersionId, "v1");
        assert.equal(loaded.cutoutDataUrl, v1Url);
        assert.ok(loaded.cutoutVersions.some((v) => v.id === "v_stale_gen"));
      });
    },
  },
  {
    id: "S4",
    name: "质检三态比较 + 错误分层 + 刷新未确认任务恢复",
    async run() {
      const mkQc = (status, issues, hasIdentityIssue = false, versionId = "v") => ({
        status,
        issues,
        hasIdentityIssue,
        thumb: "",
        versionId,
        sceneRevision: 1,
      });

      // Pass 1 failed (1 issue) vs Pass 2 unavailable -> keep_first (fixes issues === null bug)
      assert.equal(
        compareQcOutcomes(mkQc("failed", ["眼神没有看向画框"], false, "v1"), mkQc("unavailable", [], false, "v2")),
        "keep_first",
      );
      // Pass 1 failed (2 minor issues) vs Pass 2 failed (1 identity issue) -> keep_first (identity priority)
      assert.equal(
        compareQcOutcomes(
          mkQc("failed", ["边缘残留了原来的背景", "脚没有完整露出"], false, "v1"),
          mkQc("failed", ["长相和原片不够像"], true, "v2"),
        ),
        "keep_first",
      );
      // Sanity: Pass 2 passed beats Pass 1 failed
      assert.equal(
        compareQcOutcomes(mkQc("failed", ["边缘残留了原来的背景"], false, "v1"), mkQc("passed", [], false, "v2")),
        "prefer_second",
      );

      // Error hierarchy checks
      const unknownErr = new ShiguangUpstreamResultUnknownError("req_unk_1");
      assert.equal(unknownErr instanceof ShiguangFigureResultUnknown, true);
      assert.equal(unknownErr.kind, "upstream_unknown");
      assert.equal(unknownErr.requestId, "req_unk_1");

      const postErr = new ShiguangPostProcessError("blob:http://localhost/raw-1", "req_pp_2");
      assert.equal(postErr.kind, "postprocess_failed");
      assert.equal(postErr.rawResultUrl, "blob:http://localhost/raw-1");
      assert.equal(postErr.requestId, "req_pp_2");
      assert.equal(postErr instanceof ShiguangFigureResultUnknown, false);

      // Reload recovery: inflight job transitions to interrupted_unconfirmed and is never auto-retried
      const accountId = "acc_s4";
      const projectId = "sg_s4_p4";
      try {
        await saveShiguangProject(accountId, createInitialShiguangOrder("01", projectId), "");
        await putShiguangJob(accountId, {
          jobId: "job_s4_1",
          accountId,
          projectId,
          kind: "ai-outside",
          stage: "make",
          status: "inflight",
          inputRevision: 1,
          inputRefs: [],
          startedAt: Date.now() - 10_000,
          updatedAt: Date.now() - 5_000,
          requestId: "req_inflight_99",
        });

        const interrupted = await markInflightJobsInterrupted(accountId);
        assert.equal(interrupted.length, 1);
        assert.equal(interrupted[0].status, "interrupted_unconfirmed");

        const persisted = await getShiguangJob(accountId, "job_s4_1");
        assert.ok(persisted);
        assert.equal(persisted.status, "interrupted_unconfirmed");

        const queue = getShiguangTaskQueue(accountId);
        await queue.hydrate();
        const taskState = queue.getSnapshot().projectStates[projectId];
        assert.ok(taskState);
        assert.equal(taskState.hasUnconfirmed, true);
        assert.equal(taskState.status, "interrupted_unconfirmed");
        await assert.rejects(
          () => queue.enqueueFigureJob({ projectId, kind: "ai-outside", settings: {} }),
          /未确认结果/,
        );
      } finally {
        disposeShiguangTaskQueue(accountId);
        disposeShiguangOrderStore(accountId);
      }
    },
  },
  {
    id: "S5",
    name: "撤销叠加后台新版本 + 受保护版本资产与 GC 保护",
    async run() {
      const accountId = "acc_s5";
      const projectId = "sg_s5_p5";
      const blobs = {};
      for (let i = 1; i <= 7; i += 1) {
        blobs[i] = makeManagedBlobUrl(`s5_v${i}_asset`);
      }

      await withStore(accountId, async (store) => {
        const v1 = makeVersion("v1", blobs[1].url, { mirror: true, defaultEyesOut: { u: 0.31, v: 0.22 } });
        const orderP5 = {
          ...createInitialShiguangOrder("01", projectId),
          customerName: "陈先生",
          wall: { kind: "builtin", styleId: "09" },
          copy: { kind: "stock", copyNo: "15" },
          mainPhotoUrl: "data:image/jpeg;base64,S5_MAIN",
          cutoutDataUrl: v1.displayCutoutUrl,
          activeCutoutVersionId: v1.id,
          cutoutVersions: [v1],
          placement: { ...createInitialShiguangOrder("01", projectId).placement, mirror: true },
          eyesOut: { u: 0.31, v: 0.22 },
          inputRevision: 1,
        };
        await store.registerNewOrder(orderP5, { immediate: true });

        // Push V2
        const v2 = makeVersion("v2", blobs[2].url, { mirror: false, defaultEyesOut: { u: 0.44, v: 0.18 } });
        await store.commitCutoutVersion(projectId, v2, { expectedInputRevision: 1, autoSelectIfMatching: true });

        // Protect V1 (as if referenced by the user's undo stack)
        store.setProtectedVersionIds(new Set(["v1"]));

        // User edits wall / copy / customerName before switching back to V1 later
        await store.commitPatch(projectId, {
          source: "user",
          immediate: true,
          apply: () => ({
            wall: { kind: "builtin", styleId: "16" },
            copy: { kind: "stock", copyNo: "09" },
            customerName: "周女士",
          }),
        });

        // Push V3..V7 (exceeding MAX_CUTOUT_VERSIONS = 5)
        for (let i = 3; i <= 7; i += 1) {
          const ver = makeVersion(`v${i}`, blobs[i].url, {
            mirror: i % 2 === 0,
            defaultEyesOut: { u: 0.4 + i * 0.01, v: 0.2 },
          });
          const res = await store.commitCutoutVersion(projectId, ver, {
            expectedInputRevision: 1,
            autoSelectIfMatching: true,
          });
          assert.equal(res.applied, true);
        }

        // Wait briefly for fire-and-forget GC triggered by commitCutoutVersion
        await waitTicks(60);

        const afterPrune = store.getCachedOrder(projectId);
        const survivingIds = afterPrune.cutoutVersions.map((v) => v.id);
        assert.equal(survivingIds.length, 5);
        assert.ok(survivingIds.includes("v1"), "Protected V1 must survive pruning");
        assert.ok(survivingIds.includes("v7"), "Active V7 must survive pruning");
        assert.equal(survivingIds.includes("v2"), false, "Unprotected oldest V2 must be pruned");
        assert.equal(survivingIds.includes("v3"), false, "Unprotected V3 must be pruned");

        // Automatic fire-and-forget GC triggered by commitCutoutVersion must remove pruned V2/V3 blobs
        // while preserving protected V1 and active V7 blobs (no manual GC call here).
        const storedBlobKeys = new Set(await readStoreAllKeys(accountId, BLOBS_STORE));
        assert.equal(storedBlobKeys.has(blobs[1].id), true, "V1 blob must remain in IDB");
        assert.equal(storedBlobKeys.has(blobs[7].id), true, "V7 blob must remain in IDB");
        assert.equal(storedBlobKeys.has(blobs[2].id), false, "Pruned V2 blob must be GC'd");
        assert.equal(storedBlobKeys.has(blobs[3].id), false, "Pruned V3 blob must be GC'd");

        // Selecting V1 restores V1's mirror/eyesOut/displayCutoutUrl while preserving user's edited wall/copy/customerName
        const restored = await store.selectCutoutVersion(projectId, "v1");
        assert.ok(restored);
        assert.equal(restored.activeCutoutVersionId, "v1");
        assert.equal(restored.cutoutDataUrl, blobs[1].url);
        assert.equal(restored.placement.mirror, true);
        assert.deepEqual(restored.eyesOut, { u: 0.31, v: 0.22 });
        assert.deepEqual(restored.wall, { kind: "builtin", styleId: "16" });
        assert.deepEqual(restored.copy, { kind: "stock", copyNo: "09" });
        assert.equal(restored.customerName, "周女士");
      });
    },
  },
  {
    id: "S6",
    name: "删除运行中单据防复活 (Delete Active Order Tombstone)",
    async run() {
      const accountId = "acc_s6";
      const projectId = "sg_s6_p6";
      const orderP6 = {
        ...createInitialShiguangOrder("01", projectId),
        customerName: "待删单",
        mainPhotoUrl: "data:image/jpeg;base64,P6_MAIN",
      };
      const jobP6 = {
        jobId: "job_s6_active",
        accountId,
        projectId,
        kind: "ai-outside",
        stage: "make",
        status: "inflight",
        inputRevision: 1,
        inputRefs: [],
        startedAt: Date.now(),
        updatedAt: Date.now(),
      };

      await withStore(accountId, async (store) => {
        await store.registerNewOrder(orderP6, { immediate: true });
        await putShiguangJob(accountId, jobP6);
        assert.equal((await listShiguangJobs(accountId, projectId)).length, 1);

        await store.deleteProject(projectId);

        const tombstones = await listShiguangTombstones(accountId);
        assert.ok(tombstones.includes(projectId));
        assert.equal((await listShiguangProjects(accountId)).some((s) => s.projectId === projectId), false);
        assert.equal((await listShiguangJobs(accountId, projectId)).length, 0);

        const latePatch = await store.commitPatch(projectId, {
          source: "background-auto",
          apply: () => ({ customerName: "复活失败" }),
        });
        assert.equal(latePatch.applied, false);
        assert.equal(latePatch.reason, "deleted");

        await assert.rejects(
          () => saveShiguangProject(accountId, orderP6, ""),
          ShiguangProjectDeletedError,
        );
        await assert.rejects(
          () => putShiguangJob(accountId, jobP6),
          ShiguangProjectDeletedError,
        );
        assert.equal((await listShiguangProjects(accountId)).some((s) => s.projectId === projectId), false);
      });
    },
  },
  {
    id: "S7",
    name: "第 41 单留存上限保护 (40-Project Safe Retention)",
    async run() {
      const origDateNow = Date.now;
      let fakeClock = 1_700_000_000_000;
      Date.now = () => {
        fakeClock += 100;
        return fakeClock;
      };

      try {
        // Part A: 42 projects = 35 exported + 5 unexported + 1 active inflight + 1 protectedProjectIds
        const accA = "acc_s7_mixed";
        const protectedId = "sg_s7_protected";
        const inflightId = "sg_s7_inflight";
        const unexportedIds = Array.from({ length: 5 }, (_, i) => `sg_s7_unexp_${i + 1}`);
        const exportedIds = Array.from({ length: 35 }, (_, i) => `sg_s7_exp_${String(i + 1).padStart(2, "0")}`);
        const protectedSet = new Set([protectedId]);

        const makeOrder = (projectId, exported) => ({
          ...createInitialShiguangOrder("01", projectId),
          orderRevision: 1,
          lastExportedRevision: exported ? 1 : undefined,
        });

        // Save oldest protected/unexported/inflight first so only policy (not recency) saves them.
        await saveShiguangProject(accA, makeOrder(protectedId, true), "", { protectedProjectIds: protectedSet, allowSkipTrim: true });
        await saveShiguangProject(accA, makeOrder(inflightId, true), "", { protectedProjectIds: protectedSet, allowSkipTrim: true });
        await putShiguangJob(accA, {
          jobId: "job_s7_inflight",
          accountId: accA,
          projectId: inflightId,
          kind: "ai-outside",
          stage: "make",
          status: "inflight",
          inputRevision: 1,
          inputRefs: [],
          startedAt: Date.now(),
          updatedAt: Date.now(),
        });
        for (const id of unexportedIds) {
          await saveShiguangProject(accA, makeOrder(id, false), "", { protectedProjectIds: protectedSet, allowSkipTrim: true });
        }
        for (let i = 0; i < exportedIds.length; i += 1) {
          const isLast = i === exportedIds.length - 1;
          await saveShiguangProject(accA, makeOrder(exportedIds[i], true), "", {
            protectedProjectIds: protectedSet,
            allowSkipTrim: !isLast,
          });
        }

        const afterTrim = await listShiguangProjects(accA);
        const remainingIds = new Set(afterTrim.map((s) => s.projectId));
        assert.equal(afterTrim.length, 40);
        for (const keepId of [protectedId, inflightId, ...unexportedIds]) {
          assert.equal(remainingIds.has(keepId), true, `Expected ${keepId} to survive retention trim`);
        }
        assert.equal(remainingIds.has("sg_s7_exp_01"), false, "Oldest exported project must be evicted");
        assert.equal(remainingIds.has("sg_s7_exp_02"), false, "Second oldest exported project must be evicted");
        for (let i = 3; i <= 35; i += 1) {
          const id = `sg_s7_exp_${String(i).padStart(2, "0")}`;
          assert.equal(remainingIds.has(id), true, `Newer exported project ${id} must survive`);
        }

        // Part B: 41 unexported projects -> zero silently deleted, overLimit: true
        const accB = "acc_s7_unexported";
        for (let i = 1; i <= 41; i += 1) {
          await saveShiguangProject(accB, makeOrder(`sg_s7_u_${i}`, false), "");
        }
        const allUnexported = await listShiguangProjects(accB);
        assert.equal(allUnexported.length, 41);
        const pressure = await checkShiguangRetentionPressure(accB);
        assert.equal(pressure.overLimit, true);
        assert.equal(pressure.totalCount, 41);
        assert.equal(pressure.maxCount, 40);
        assert.equal(pressure.protectedCount, 41);
        assert.equal(pressure.evictableCount, 0);
      } finally {
        Date.now = origDateNow;
      }
    },
  },
  {
    id: "S8",
    name: "文件夹原片 LRU 淘汰不失联 (9+ Raw Folder Photos LRU Eviction)",
    async run() {
      const accountId = "acc_s8";
      const projectId = "sg_s8_p8";
      clearFullResCache();

      const rawUrls = [];
      const raw1Url = setCachedFullResUrl("raw_1", new Blob(["RAW_PHOTO_1_PAYLOAD"], { type: "image/jpeg" }));
      rawUrls.push(raw1Url);

      // Import raw_1 into Shiguang BEFORE rolling past MAX_FULL_RES_CACHE = 8
      const ownedUrl = await ensureOwnedManagedBlob(raw1Url);
      assert.notEqual(ownedUrl, raw1Url, "Owned managed clone must have its own blob URL");
      const ownedEntry = getManagedBlobEntry(ownedUrl);
      assert.ok(ownedEntry);

      await withStore(accountId, async (store) => {
        await store.registerNewOrder(
          {
            ...createInitialShiguangOrder("01", projectId),
            mainPhotoUrl: ownedUrl,
            mainPhotoName: "raw_1.jpg",
          },
          { immediate: true },
        );
      });

      // Roll through raw_2..raw_10 (evicting and revoking raw_1 and raw_2)
      for (let i = 2; i <= 10; i += 1) {
        rawUrls.push(setCachedFullResUrl(`raw_${i}`, new Blob([`RAW_PHOTO_${i}_PAYLOAD`], { type: "image/jpeg" })));
      }

      // Original raw_1 and raw_2 URLs must now throw on fetch
      await assert.rejects(() => fetch(rawUrls[0]), TypeError);
      await assert.rejects(() => fetch(rawUrls[1]), TypeError);
      // raw_3 remains live
      assert.equal(await (await fetch(rawUrls[2])).text(), "RAW_PHOTO_3_PAYLOAD");

      // Shiguang's owned blob URL STILL fetches cleanly
      assert.equal(await (await fetch(ownedUrl)).text(), "RAW_PHOTO_1_PAYLOAD");

      // Simulate cold reload: drop in-memory managed blob + reset IDB connections, then rehydrate from IDB
      releaseManagedBlobById(ownedEntry.id);
      resetShiguangDbConnectionsForTest();
      const rehydrated = await loadShiguangProject(accountId, projectId);
      assert.ok(rehydrated);
      assert.equal(rehydrated.missingAssetFields, undefined);
      assert.ok(rehydrated.mainPhotoUrl.startsWith("blob:"));
      assert.equal(await (await fetch(rehydrated.mainPhotoUrl)).text(), "RAW_PHOTO_1_PAYLOAD");
      clearFullResCache();
    },
  },
  {
    id: "S9",
    name: "迁移中断续跑 (Resumable Idempotent v2 Migration)",
    async run() {
      const accountId = "acc_s9";
      const dbName = `${DB_PREFIX}${accountId}`;
      const db = await openShiguangDb(accountId);

      // Seed 4 legacy v1 records directly into PROJECTS_STORE, with 1 summary already populated
      const legacyRecords = [
        { id: "sg_s9_1", refined: false, cutout: "data:image/png;base64,LEGACY_PLAIN_1" },
        { id: "sg_s9_2", refined: true, cutout: "data:image/png;base64,LEGACY_REFINED_2" },
        { id: "sg_s9_3", refined: false, cutout: "data:image/png;base64,LEGACY_PLAIN_3" },
        { id: "sg_s9_4", refined: false, cutout: "" },
      ];
      const tx = db.transaction([PROJECTS_STORE, SUMMARIES_STORE], "readwrite");
      legacyRecords.forEach((item, idx) => {
        const orderState = {
          ...createInitialShiguangOrder("01", item.id),
          schemaVersion: 1,
          orderRevision: undefined,
          inputRevision: undefined,
          cutoutVersions: undefined,
          activeCutoutVersionId: undefined,
          title: `历史单 ${idx + 1}`,
          cutoutDataUrl: item.cutout,
          edgeRefine: item.refined ? { shrinkPx: 1, featherPx: 2 } : { shrinkPx: 0, featherPx: 0 },
        };
        tx.objectStore(PROJECTS_STORE).put({
          projectId: item.id,
          title: orderState.title,
          styleId: "01",
          createdAt: 1_690_000_000_000 + idx,
          updatedAt: 1_690_000_000_000 + idx,
          completedSteps: 1,
          previewThumbUrl: "",
          orderState,
        });
      });
      // Pre-populate 1 summary so migration proves it is NOT skipped when summaries is non-empty
      tx.objectStore(SUMMARIES_STORE).put({
        projectId: "sg_s9_1",
        title: "历史单 1",
        customerName: "",
        orderNo: "",
        styleId: "01",
        createdAt: 1_690_000_000_000,
        updatedAt: 1_690_000_000_000,
        completedSteps: 1,
        previewThumbUrl: "/shiguang/samples-thumb/01.webp",
        hasMainPhoto: false,
      });
      await waitTx(tx, "seed legacy records");

      // Inject transient write failure on the 3rd project during first migration run
      let injectedOnce = false;
      idbHooks.onPut = (targetDb, storeName, value) => {
        if (!injectedOnce && targetDb === dbName && storeName === PROJECTS_STORE && value?.projectId === "sg_s9_3") {
          injectedOnce = true;
          throw createDomError("QuotaExceededError", "Simulated transient write failure on 3rd project");
        }
      };

      const firstRun = await ensureShiguangMigration(accountId);
      assert.equal(injectedOnce, true);
      assert.equal(firstRun.failedCount, 1);
      assert.equal(firstRun.migratedCount, 3);

      const metaAfterFail = await readStoreValue(accountId, META_STORE, "migration_v2");
      assert.equal(metaAfterFail?.completed ?? false, false, "migration_v2 must NOT be marked completed on partial failure");
      assert.equal((await readStoreAllKeys(accountId, PROJECTS_STORE)).length, 4, "No records may be lost");

      // Clear injected failure, reset connection cache, and resume migration
      idbHooks.onPut = null;
      resetShiguangDbConnectionsForTest();
      const secondRun = await ensureShiguangMigration(accountId);
      assert.equal(secondRun.failedCount, 0);
      assert.equal(secondRun.migratedCount, 1);

      const metaAfterResume = await readStoreValue(accountId, META_STORE, "migration_v2");
      assert.equal(metaAfterResume?.completed, true);
      assert.equal(metaAfterResume?.schemaVersion, SHIGUANG_ORDER_SCHEMA_VERSION);

      const allSummaryKeys = await readStoreAllKeys(accountId, SUMMARIES_STORE);
      assert.equal(allSummaryKeys.length, 4);

      for (const item of legacyRecords) {
        const rec = await readStoreValue(accountId, PROJECTS_STORE, item.id);
        assert.ok(rec);
        assert.equal(rec.orderState.schemaVersion, 2);
      }

      const refinedRec = await readStoreValue(accountId, PROJECTS_STORE, "sg_s9_2");
      assert.equal(refinedRec.orderState.cutoutVersions.length, 1);
      assert.equal(refinedRec.orderState.cutoutVersions[0].rawCutoutUrl, "", "Refined legacy cutout must NOT fabricate rawCutoutUrl");
      assert.equal(refinedRec.orderState.cutoutVersions[0].displayCutoutUrl, "data:image/png;base64,LEGACY_REFINED_2");

      const plainRec = await readStoreValue(accountId, PROJECTS_STORE, "sg_s9_1");
      assert.equal(plainRec.orderState.cutoutVersions[0].rawCutoutUrl, "data:image/png;base64,LEGACY_PLAIN_1");
      assert.equal(plainRec.orderState.cutoutVersions[0].displayCutoutUrl, "data:image/png;base64,LEGACY_PLAIN_1");
    },
  },
  {
    id: "S10",
    name: "双标签页同开同单 (Single-Writer Multi-Tab Election & Takeover)",
    async run() {
      const accountId = "acc_s10";
      const projectId = "sg_s10_shared";

      // Verify ShiguangTabLockManager election & takeover directly AND via store readonly gating
      const storeA = new ShiguangOrderStore(accountId, { debounceMs: 50 });
      await storeA.tabLock.ready();
      const storeB = new ShiguangOrderStore(accountId, { debounceMs: 50 });
      await storeB.tabLock.ready();

      try {
        assert.equal(storeA.tabLock instanceof ShiguangTabLockManager, true);
        assert.equal(storeB.tabLock instanceof ShiguangTabLockManager, true);
        assert.equal(storeA.tabLock.getRole(), "leader");
        assert.equal(storeB.tabLock.getRole(), "readonly");
        assert.equal(storeA.getSnapshot().tabRole, "leader");
        assert.equal(storeB.getSnapshot().tabRole, "readonly");

        await storeA.registerNewOrder(
          { ...createInitialShiguangOrder("01", projectId), customerName: "TabA初始" },
          { immediate: true },
        );

        // Tab B must be blocked from writing while readonly
        const blockedWrite = await storeB.commitPatch(projectId, {
          source: "user",
          apply: () => ({ customerName: "TabB越权写入" }),
        });
        assert.equal(blockedWrite.applied, false);
        assert.equal(blockedWrite.reason, "readonly_tab");

        // Tab B requests takeover -> Tab A yields to readonly, Tab B becomes leader
        const tookOver = await storeB.tabLock.requestTakeover();
        assert.equal(tookOver, true);
        assert.equal(storeA.tabLock.getRole(), "readonly");
        assert.equal(storeB.tabLock.getRole(), "leader");
        assert.equal(storeA.getSnapshot().tabRole, "readonly");
        assert.equal(storeB.getSnapshot().tabRole, "leader");

        // Post-takeover: Tab A is now readonly, Tab B can write cleanly
        const blockedA = await storeA.commitPatch(projectId, {
          source: "user",
          apply: () => ({ customerName: "TabA过期写入" }),
        });
        assert.equal(blockedA.applied, false);
        assert.equal(blockedA.reason, "readonly_tab");

        const allowedB = await storeB.commitPatch(projectId, {
          source: "user",
          immediate: true,
          apply: () => ({ customerName: "TabB接管写入" }),
        });
        assert.equal(allowedB.applied, true);
        assert.equal(allowedB.order.customerName, "TabB接管写入");
      } finally {
        storeA.dispose();
        storeB.dispose();
      }
    },
  },
  {
    id: "S11",
    name: "KADA 跨工序深链接刷新 + 复制真实封面",
    async run() {
      const deepSearch = "?ws=shiguang&v=order&id=sg_deep_1&panel=refine";
      assert.equal(parseWorkspaceFromSearch(deepSearch), "shiguang");
      assert.deepEqual(parseShiguangRouteFromSearch(deepSearch), {
        view: "order",
        projectId: "sg_deep_1",
        panel: "refine",
      });

      assert.equal(buildKadaWorkspaceUrl("theme", { currentSearch: deepSearch }), "/?ws=theme");

      assert.equal(
        getNavigationHistoryMode({ view: "orders" }, { view: "order", projectId: "sg_1" }),
        "push",
      );
      assert.equal(
        getNavigationHistoryMode({ view: "order", projectId: "sg_1" }, { view: "order", projectId: "sg_2" }),
        "push",
      );
      assert.equal(
        getNavigationHistoryMode(
          { view: "order", projectId: "sg_1" },
          { view: "order", projectId: "sg_1", panel: "refine" },
        ),
        "replace",
      );
      assert.equal(
        getNavigationHistoryMode(
          { view: "order", projectId: "sg_1", panel: "refine" },
          { view: "order", projectId: "sg_1" },
        ),
        "replace",
      );

      // Duplicate project preserves real previewThumbUrl, gets new projectId, resets lastExportedRevision
      const accountId = "acc_s11";
      const srcOrder = {
        ...createInitialShiguangOrder("09", "sg_s11_src"),
        title: "09 香槟暖光",
        orderRevision: 3,
        lastExportedRevision: 3,
        lastExportedVersionId: "v_exp",
        mainPhotoUrl: "data:image/jpeg;base64,S11_MAIN",
      };
      const realCover = "data:image/jpeg;base64,REALCOVER";
      await saveShiguangProject(accountId, srcOrder, realCover);

      const duplicated = await duplicateShiguangProject(accountId, srcOrder.projectId);
      assert.ok(duplicated);
      assert.notEqual(duplicated.summary.projectId, srcOrder.projectId);
      assert.equal(duplicated.summary.previewThumbUrl, realCover);
      assert.equal(duplicated.summary.previewThumbUrl.startsWith("/shiguang/samples-thumb/"), false);
      assert.equal(duplicated.order.lastExportedRevision, undefined);
      assert.equal(duplicated.summary.lastExportedRevision, undefined);
      assert.equal(duplicated.order.orderRevision, 1);

      const listed = await listShiguangProjects(accountId);
      const dupSum = listed.find((s) => s.projectId === duplicated.summary.projectId);
      assert.ok(dupSum);
      assert.equal(dupSum.previewThumbUrl, realCover);
    },
  },
];

/* -------------------------------------------------------------------------- */
/* 6. Runner & Summary Table                                                   */
/* -------------------------------------------------------------------------- */

const results = [];
for (const scenario of scenarios) {
  const start = performance.now();
  try {
    await scenario.run();
    results.push({ id: scenario.id, name: scenario.name, status: "PASS", ms: Math.round(performance.now() - start) });
  } catch (err) {
    results.push({
      id: scenario.id,
      name: scenario.name,
      status: "FAIL",
      ms: Math.round(performance.now() - start),
      error: err instanceof Error ? err.stack || err.message : String(err),
    });
  } finally {
    idbHooks.onPut = null;
  }
}

resetShiguangDbConnectionsForTest();

console.log("\nShiguang v2 High-Risk Behavioral Verification (S1..S11)");
console.log("─".repeat(76));
for (const r of results) {
  const badge = r.status === "PASS" ? "PASS" : "FAIL";
  console.log(`${r.id.padEnd(4)} | ${badge} | ${String(r.ms).padStart(4)}ms | ${r.name}`);
  if (r.error) {
    console.log(`     -> ${r.error}`);
  }
}
console.log("─".repeat(76));
const passCount = results.filter((r) => r.status === "PASS").length;
console.log(`TOTAL: ${passCount}/${results.length} PASS`);

process.exit(passCount === results.length ? 0 : 1);

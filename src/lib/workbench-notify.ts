export type NotifyToneId =
  | "glass"
  | "triple"
  | "bell"
  | "drop"
  | "rise"
  | "custom";

export interface BuiltinToneDescriptor {
  id: Exclude<NotifyToneId, "custom">;
  name: string;
  /** [frequencyHz, startOffsetSec, durationSec] */
  notes: Array<[number, number, number]>;
}

export const BUILTIN_NOTIFY_TONES: BuiltinToneDescriptor[] = [
  { id: "glass", name: "玻璃轻响", notes: [[1046, 0, 0.38], [1568, 0.12, 0.48]] },
  {
    id: "triple",
    name: "三音轻讯",
    notes: [[880, 0, 0.18], [1175, 0.14, 0.18], [1568, 0.28, 0.3]],
  },
  { id: "bell", name: "柔和铃声", notes: [[784, 0, 0.65], [1175, 0.04, 0.5]] },
  { id: "drop", name: "水滴", notes: [[1397, 0, 0.2], [1046, 0.2, 0.28]] },
  {
    id: "rise",
    name: "完成和弦",
    notes: [[660, 0, 0.32], [880, 0.13, 0.32], [1046, 0.26, 0.4]],
  },
];

export interface NotifyPreferences {
  soundEnabled: boolean;
  tone: NotifyToneId;
  volume: number; // 0..1
  desktopEnabled: boolean;
  customSoundName?: string;
}

export const DEFAULT_NOTIFY_PREFERENCES: NotifyPreferences = {
  soundEnabled: false,
  tone: "glass",
  volume: 0.55,
  desktopEnabled: false,
};

const STORAGE_PREFIX = "kada_notify_prefs_v1_";
const AUDIO_DB_PREFIX = "kada_notify_audio_v1_";
const AUDIO_STORE = "audio";
const MAX_CUSTOM_AUDIO_BYTES = 5 * 1024 * 1024;
const MAX_CUSTOM_AUDIO_SEC = 15;

let sharedAudioCtx: AudioContext | null = null;
let activeSource: AudioBufferSourceNode | null = null;
let originalDocTitle: string | null = null;
let titleFocusBound = false;

export function normalizeNotifyPreferences(
  raw?: Partial<NotifyPreferences> | null
): NotifyPreferences {
  const candidateTone = raw?.tone;
  const validTone: NotifyToneId =
    candidateTone === "custom" ||
    (candidateTone !== undefined &&
      BUILTIN_NOTIFY_TONES.some((t) => t.id === candidateTone))
      ? candidateTone
      : "glass";
  return {
    soundEnabled: Boolean(raw?.soundEnabled),
    tone: validTone,
    volume:
      typeof raw?.volume === "number" && Number.isFinite(raw.volume)
        ? Math.max(0, Math.min(1, raw.volume))
        : 0.55,
    desktopEnabled: Boolean(raw?.desktopEnabled),
    customSoundName:
      typeof raw?.customSoundName === "string" && raw.customSoundName.trim()
        ? raw.customSoundName.trim()
        : undefined,
  };
}

export function loadNotifyPreferences(accountId: string): NotifyPreferences {
  if (typeof window === "undefined") return { ...DEFAULT_NOTIFY_PREFERENCES };
  try {
    const text = window.localStorage.getItem(
      `${STORAGE_PREFIX}${accountId || "default"}`
    );
    if (!text) return { ...DEFAULT_NOTIFY_PREFERENCES };
    return normalizeNotifyPreferences(
      JSON.parse(text) as Partial<NotifyPreferences>
    );
  } catch {
    return { ...DEFAULT_NOTIFY_PREFERENCES };
  }
}

export function saveNotifyPreferences(
  accountId: string,
  prefs: NotifyPreferences
): NotifyPreferences {
  const normalized = normalizeNotifyPreferences(prefs);
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(
        `${STORAGE_PREFIX}${accountId || "default"}`,
        JSON.stringify(normalized)
      );
    } catch {
      // ignore quota errors
    }
  }
  return normalized;
}

function openAudioDb(accountId: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("当前浏览器不支持本地音频存储"));
      return;
    }
    const req = indexedDB.open(
      `${AUDIO_DB_PREFIX}${accountId || "default"}`,
      1
    );
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(AUDIO_STORE)) {
        req.result.createObjectStore(AUDIO_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("无法打开音频存储"));
  });
}

async function getAudioContext(): Promise<AudioContext> {
  if (!sharedAudioCtx) {
    const AudioCtor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioCtor) throw new Error("当前浏览器不支持 Web Audio 播放");
    sharedAudioCtx = new AudioCtor();
  }
  if (sharedAudioCtx.state === "suspended") {
    await sharedAudioCtx.resume();
  }
  return sharedAudioCtx;
}

export function unlockNotifyAudio(): void {
  if (typeof window === "undefined") return;
  void getAudioContext().catch(() => {});
}

export function synthesizeTone(
  context: AudioContext,
  toneId: NotifyToneId,
  volume = 0.55
): void {
  const tone =
    BUILTIN_NOTIFY_TONES.find((t) => t.id === toneId) ??
    BUILTIN_NOTIFY_TONES[0];
  for (const [frequency, offset, duration] of tone.notes) {
    const osc = context.createOscillator();
    const gain = context.createGain();
    const start = context.currentTime + offset;
    osc.type = "sine";
    osc.frequency.value = frequency;
    gain.gain.setValueAtTime(0, start);
    gain.gain.linearRampToValueAtTime(
      Math.max(0.0001, (volume * 0.22) / tone.notes.length),
      start + 0.012
    );
    gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
    osc.connect(gain);
    gain.connect(context.destination);
    osc.start(start);
    osc.stop(start + duration + 0.02);
  }
}

export async function saveCustomNotifySound(
  accountId: string,
  file: File
): Promise<string> {
  if (file.size > MAX_CUSTOM_AUDIO_BYTES) {
    throw new Error("自定义提示音需不超过 5 MB");
  }
  const ctx = await getAudioContext();
  const ab = await file.arrayBuffer();
  const decoded = await ctx.decodeAudioData(ab.slice(0));
  if (decoded.duration <= 0 || decoded.duration > MAX_CUSTOM_AUDIO_SEC) {
    throw new Error("自定义提示音时长需控制在 15 秒以内");
  }
  const db = await openAudioDb(accountId);
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(AUDIO_STORE, "readwrite");
    tx.objectStore(AUDIO_STORE).put({ name: file.name, blob: file }, "custom");
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("保存自定义音频失败"));
  });
  return file.name;
}

export async function removeCustomNotifySound(accountId: string): Promise<void> {
  const db = await openAudioDb(accountId);
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(AUDIO_STORE, "readwrite");
    tx.objectStore(AUDIO_STORE).delete("custom");
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("移除自定义音频失败"));
  });
}

async function loadCustomNotifyBlob(accountId: string): Promise<Blob | null> {
  try {
    const db = await openAudioDb(accountId);
    const rec = await new Promise<{ blob?: Blob } | undefined>(
      (resolve, reject) => {
        const tx = db.transaction(AUDIO_STORE, "readonly");
        const req = tx.objectStore(AUDIO_STORE).get("custom");
        req.onsuccess = () =>
          resolve(req.result as { blob?: Blob } | undefined);
        req.onerror = () => reject(req.error);
      }
    );
    return rec?.blob instanceof Blob ? rec.blob : null;
  } catch {
    return null;
  }
}

export async function playNotifySound(
  accountId: string,
  override?: Partial<NotifyPreferences>
): Promise<void> {
  if (typeof window === "undefined") return;
  const prefs = normalizeNotifyPreferences({
    ...loadNotifyPreferences(accountId),
    ...override,
  });
  const ctx = await getAudioContext();
  if (activeSource) {
    try {
      activeSource.stop();
    } catch {
      // ignore
    }
    activeSource = null;
  }
  if (prefs.tone === "custom") {
    const blob = await loadCustomNotifyBlob(accountId);
    if (blob) {
      const buffer = await ctx.decodeAudioData(await blob.arrayBuffer());
      const src = ctx.createBufferSource();
      const gain = ctx.createGain();
      src.buffer = buffer;
      gain.gain.value = prefs.volume;
      src.connect(gain);
      gain.connect(ctx.destination);
      activeSource = src;
      src.start();
      return;
    }
  }
  synthesizeTone(ctx, prefs.tone, prefs.volume);
}

export async function requestDesktopNotifyPermission(): Promise<NotificationPermission | "unsupported"> {
  if (typeof window === "undefined" || !("Notification" in window)) {
    return "unsupported";
  }
  return await Notification.requestPermission();
}

export function notifyGenerationComplete(
  accountId: string,
  summary: string
): void {
  if (typeof window === "undefined") return;
  const prefs = loadNotifyPreferences(accountId);

  if (prefs.soundEnabled) {
    void playNotifySound(accountId, prefs).catch(() => {});
  }

  if (typeof document !== "undefined" && document.hidden) {
    if (originalDocTitle === null) {
      originalDocTitle = document.title;
    }
    document.title = `✓ ${summary} · KADA`;
    if (!titleFocusBound) {
      titleFocusBound = true;
      window.addEventListener("focus", () => {
        if (originalDocTitle !== null) {
          document.title = originalDocTitle;
        }
      });
    }
    if (
      prefs.desktopEnabled &&
      "Notification" in window &&
      Notification.permission === "granted"
    ) {
      try {
        const n = new Notification("KADA Studio 出片完成", {
          body: summary,
          tag: "kada-generation-ready",
        });
        n.onclick = () => {
          window.focus();
          n.close();
        };
      } catch {
        // ignore notification errors
      }
    }
  }
}

interface SafeStorage {
  isEncryptionAvailable(): boolean;
  encryptString(value: string): Buffer;
  decryptString(buffer: Buffer): string;
}

let cached: SafeStorage | null | undefined;

/** 优先用 Electron 的 safeStorage（macOS Keychain / Windows DPAPI / Linux keyring） */
function loadSafeStorage(): SafeStorage | null {
  if (cached !== undefined) return cached;

  const req = (window as unknown as { require?: (name: string) => unknown }).require;
  if (!req) {
    cached = null;
    return null;
  }

  const candidates: Array<() => SafeStorage | undefined> = [
    () => (req("electron") as { safeStorage?: SafeStorage } | undefined)?.safeStorage,
    () => {
      const remote = req("@electron/remote") as
        | { require?: (name: string) => { safeStorage?: SafeStorage } }
        | undefined;
      return remote?.require?.("electron")?.safeStorage;
    },
    () => (req("@electron/remote") as { safeStorage?: SafeStorage } | undefined)?.safeStorage,
  ];

  for (const get of candidates) {
    try {
      const storage = get();
      if (storage && typeof storage.encryptString === "function" && storage.isEncryptionAvailable()) {
        cached = storage;
        return storage;
      }
    } catch {
      /* 试下一种取法 */
    }
  }

  cached = null;
  return null;
}

/** 返回 "v1:<base64>"；系统钥匙串不可用时返回 null，调用方回退为不加密 */
export function encryptCookie(value: string): string | null {
  if (!value) return null;
  const storage = loadSafeStorage();
  if (!storage) return null;
  try {
    return `v1:${storage.encryptString(value).toString("base64")}`;
  } catch {
    return null;
  }
}

export function decryptCookie(payload: string): string | null {
  if (!payload.startsWith("v1:")) return null;
  const storage = loadSafeStorage();
  if (!storage) return null;
  try {
    return storage.decryptString(Buffer.from(payload.slice(3), "base64"));
  } catch {
    return null;
  }
}

export interface StorageAreaAdapter {
  get<T extends Record<string, unknown>>(keys?: string[] | null): Promise<T>;
  set(items: Record<string, unknown>): Promise<void>;
  remove(keys: string | string[]): Promise<void>;
  clear(): Promise<void>;
}

export interface ExtensionStorage {
  readonly local: StorageAreaAdapter;
  readonly session: StorageAreaAdapter;
}

function wrapChromeArea(
  area: chrome.storage.StorageArea,
  beforeAccess?: () => Promise<void>
): StorageAreaAdapter {
  return {
    async get<T extends Record<string, unknown>>(keys?: string[] | null): Promise<T> {
      if (beforeAccess) await beforeAccess();
      const res = await area.get(keys ?? null);
      return (res ?? {}) as T;
    },
    async set(items: Record<string, unknown>): Promise<void> {
      if (beforeAccess) await beforeAccess();
      await area.set(items);
    },
    async remove(keys: string | string[]): Promise<void> {
      if (beforeAccess) await beforeAccess();
      await area.remove(keys);
    },
    async clear(): Promise<void> {
      if (beforeAccess) await beforeAccess();
      await area.clear();
    }
  };
}

export function createChromeStorageAdapter(
  onBeforeSessionAccess?: () => Promise<void>
): ExtensionStorage {
  return {
    local: wrapChromeArea(chrome.storage.local),
    session: wrapChromeArea(chrome.storage.session, onBeforeSessionAccess)
  };
}

function createMemoryArea(): StorageAreaAdapter {
  const map = new Map<string, unknown>();

  const cloneVal = <V>(val: V): V =>
    val === undefined ? undefined! : (JSON.parse(JSON.stringify(val)) as V);

  return {
    async get<T extends Record<string, unknown>>(keys?: string[] | null): Promise<T> {
      const out: Record<string, unknown> = {};
      if (!keys) {
        for (const [k, v] of map.entries()) out[k] = cloneVal(v);
      } else {
        for (const k of keys) {
          if (map.has(k)) out[k] = cloneVal(map.get(k));
        }
      }
      return out as T;
    },
    async set(items: Record<string, unknown>): Promise<void> {
      for (const [k, v] of Object.entries(items)) {
        map.set(k, cloneVal(v));
      }
    },
    async remove(keys: string | string[]): Promise<void> {
      const arr = Array.isArray(keys) ? keys : [keys];
      for (const k of arr) map.delete(k);
    },
    async clear(): Promise<void> {
      map.clear();
    }
  };
}

export function createMemoryStorageAdapter(): ExtensionStorage {
  return {
    local: createMemoryArea(),
    session: createMemoryArea()
  };
}

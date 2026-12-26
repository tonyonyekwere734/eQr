import type { KV } from "./engine";

// In-memory store (tests, and the fallback when IndexedDB is unavailable)
export function memoryKV(): KV & { dump(): Record<string, unknown> } {
  const data = new Map<string, unknown>();
  return {
    async get<T>(key: string) { return data.get(key) as T | undefined; },
    async set(key: string, value: unknown) { data.set(key, JSON.parse(JSON.stringify(value))); },
    async del(key: string) { data.delete(key); },
    async keys(prefix: string) { return [...data.keys()].filter((k) => k.startsWith(prefix)); },
    dump() { return Object.fromEntries(data); },
  };
}

// IndexedDB store used on the gate phone. Survives closing and reopening the app.
export function idbKV(): KV {
  let opened: Promise<IDBDatabase> | null = null;
  const open = () =>
    (opened ??= new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open("gate", 1);
      req.onupgradeneeded = () => req.result.createObjectStore("kv");
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    }));
  const run = async <T,>(mode: IDBTransactionMode, fn: (store: IDBObjectStore) => IDBRequest<T>) => {
    const db = await open();
    return new Promise<T>((resolve, reject) => {
      const req = fn(db.transaction("kv", mode).objectStore("kv"));
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  };
  return {
    async get<T>(key: string) { return (await run<unknown>("readonly", (s) => s.get(key))) as T | undefined; },
    async set(key: string, value: unknown) { await run("readwrite", (s) => s.put(value, key)); },
    async del(key: string) { await run("readwrite", (s) => s.delete(key)); },
    async keys(prefix: string) {
      const all = await run<IDBValidKey[]>("readonly", (s) => s.getAllKeys());
      return all.map(String).filter((k) => k.startsWith(prefix));
    },
  };
}

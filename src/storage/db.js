import { DB_NAME, DB_VERSION } from "../common/constants.js";

let dbPromise = null;

export function openDb() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains("tabStates")) {
        const store = db.createObjectStore("tabStates", { keyPath: "tabId" });
        store.createIndex("windowId", "windowId", { unique: false });
        store.createIndex("groupId", "groupId", { unique: false });
      }
      if (!db.objectStoreNames.contains("groupMeta")) {
        const store = db.createObjectStore("groupMeta", { keyPath: "groupId" });
        store.createIndex("windowId", "windowId", { unique: false });
      }
      if (!db.objectStoreNames.contains("runLog")) {
        const store = db.createObjectStore("runLog", { keyPath: "runId" });
        store.createIndex("timestamp", "timestamp", { unique: false });
        store.createIndex("windowId", "windowId", { unique: false });
      }
      if (!db.objectStoreNames.contains("userPref")) {
        db.createObjectStore("userPref", { keyPath: "id" });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  return dbPromise;
}

export async function withStore(storeName, mode, fn) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, mode);
    const store = tx.objectStore(storeName);
    const result = fn(store);
    tx.oncomplete = () => resolve(result);
    tx.onerror = () => reject(tx.error);
  });
}

export async function getByKey(storeName, key) {
  return withStore(storeName, "readonly", (store) => {
    return new Promise((resolve, reject) => {
      const req = store.get(key);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
  });
}

export async function putValue(storeName, value) {
  return withStore(storeName, "readwrite", (store) => {
    store.put(value);
  });
}

export async function deleteByKey(storeName, key) {
  return withStore(storeName, "readwrite", (store) => {
    store.delete(key);
  });
}

export async function getAll(storeName) {
  return withStore(storeName, "readonly", (store) => {
    return new Promise((resolve, reject) => {
      const req = store.getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error);
    });
  });
}

export async function getAllByIndex(storeName, indexName, key) {
  return withStore(storeName, "readonly", (store) => {
    return new Promise((resolve, reject) => {
      const index = store.index(indexName);
      const req = index.getAll(key);
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error);
    });
  });
}

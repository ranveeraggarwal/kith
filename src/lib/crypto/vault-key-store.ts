/**
 * @fileoverview IndexedDB storage for persisting non-extractable AES-256-GCM
 * vault CryptoKeys across page reloads on trusted devices.
 */

const VAULT_DB_NAME = 'kith-e2ee-vault';
const VAULT_DB_VERSION = 1;
const VAULT_STORE_NAME = 'keys';

interface PersistedVaultKeyEntry {
  userId: string;
  keyVersion: number;
  dek: CryptoKey;
}

function isCryptoKeyLike(value: unknown): value is CryptoKey {
  return (
    typeof value === 'object' &&
    value !== null &&
    'type' in value &&
    value.type === 'secret' &&
    'algorithm' in value
  );
}

function isPersistedEntry(value: unknown): value is PersistedVaultKeyEntry {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  return (
    'userId' in value && typeof value.userId === 'string' &&
    'keyVersion' in value && typeof value.keyVersion === 'number' &&
    'dek' in value && isCryptoKeyLike(value.dek)
  );
}

function getIndexedDbFactory(): IDBFactory | null {
  if (typeof globalThis === 'undefined' || !('indexedDB' in globalThis)) {
    return null;
  }
  try {
    return globalThis.indexedDB ?? null;
  } catch {
    return null;
  }
}

function openVaultDatabase(): Promise<IDBDatabase | null> {
  const idb = getIndexedDbFactory();
  if (idb === null) {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    try {
      const request = idb.open(VAULT_DB_NAME, VAULT_DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(VAULT_STORE_NAME)) {
          db.createObjectStore(VAULT_STORE_NAME, { keyPath: 'userId' });
        }
      };
      request.onsuccess = () => {
        resolve(request.result);
      };
      request.onerror = () => {
        resolve(null);
      };
    } catch {
      resolve(null);
    }
  });
}

function runReadOnly<T>(
  db: IDBDatabase,
  operation: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T | null> {
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(VAULT_STORE_NAME, 'readonly');
      const request = operation(tx.objectStore(VAULT_STORE_NAME));
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function runReadWrite(
  db: IDBDatabase,
  operation: (store: IDBObjectStore) => void,
): Promise<boolean> {
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(VAULT_STORE_NAME, 'readwrite');
      operation(tx.objectStore(VAULT_STORE_NAME));
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
      tx.onabort = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

/**
 * Loads a previously persisted non-extractable DEK from IndexedDB if its
 * `keyVersion` matches the server vault record.
 */
export async function loadPersistedDek(
  userId: string,
  expectedKeyVersion: number,
): Promise<CryptoKey | null> {
  const db = await openVaultDatabase();
  if (db === null) {
    return null;
  }
  try {
    const raw: unknown = await runReadOnly(db, (store) => store.get(userId));
    if (!isPersistedEntry(raw) || raw.keyVersion !== expectedKeyVersion) {
      return null;
    }
    return raw.dek;
  } finally {
    db.close();
  }
}

/** Saves a non-extractable DEK in IndexedDB for "Stay unlocked on this device". */
export async function savePersistedDek(
  userId: string,
  keyVersion: number,
  dek: CryptoKey,
): Promise<boolean> {
  const db = await openVaultDatabase();
  if (db === null) {
    return false;
  }
  try {
    const entry: PersistedVaultKeyEntry = { userId, keyVersion, dek };
    return await runReadWrite(db, (store) => {
      store.put(entry);
    });
  } finally {
    db.close();
  }
}

/** Removes a single user's persisted DEK from IndexedDB. */
export async function deletePersistedDek(userId: string): Promise<void> {
  const db = await openVaultDatabase();
  if (db === null) {
    return;
  }
  try {
    await runReadWrite(db, (store) => {
      store.delete(userId);
    });
  } finally {
    db.close();
  }
}

/** Wipes every persisted DEK from IndexedDB (for example on sign-out). */
export async function clearAllPersistedDeks(): Promise<void> {
  const db = await openVaultDatabase();
  if (db === null) {
    return;
  }
  try {
    await runReadWrite(db, (store) => {
      store.clear();
    });
  } finally {
    db.close();
  }
}

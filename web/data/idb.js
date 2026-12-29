/* IndexedDB offline storage scoped strictly by signed-in userId.
 * Private cached snapshots and pending mutations are removed on completed sign-out.
 */

const DB_NAME = 'krishisense-offline-db';
const DB_VERSION = 1;

function openDb() {
  return new Promise((resolve, reject) => {
    if (!('indexedDB' in window)) {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('snapshots')) {
        db.createObjectStore('snapshots', { keyPath: 'key' });
      }
      if (!db.objectStoreNames.contains('outbox')) {
        const store = db.createObjectStore('outbox', { keyPath: 'client_mutation_id' });
        store.createIndex('by_user', 'user_id', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Failed to open IndexedDB'));
  });
}

export async function saveSnapshot(userId, scopeKey, data) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('snapshots', 'readwrite');
    tx.objectStore('snapshots').put({
      key: `${userId}::${scopeKey}`,
      user_id: userId,
      scope: scopeKey,
      data,
      saved_at: new Date().toISOString(),
    });
    tx.oncomplete = () => resolve(true);
    tx.onerror = () => reject(tx.error);
  });
}

export async function loadSnapshot(userId, scopeKey) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('snapshots', 'readonly');
    const req = tx.objectStore('snapshots').get(`${userId}::${scopeKey}`);
    req.onsuccess = () => resolve(req.result || null);
    req.onerror = () => reject(req.error);
  });
}

export async function enqueueMutation(userId, item) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('outbox', 'readwrite');
    tx.objectStore('outbox').put({
      ...item,
      user_id: userId,
      created_at: item.created_at || new Date().toISOString(),
      attempts: item.attempts || 0,
      last_error: item.last_error || null,
    });
    tx.oncomplete = () => resolve(true);
    tx.onerror = () => reject(tx.error);
  });
}

export async function listPendingMutations(userId) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('outbox', 'readonly');
    const idx = tx.objectStore('outbox').index('by_user');
    const req = idx.getAll(userId);
    req.onsuccess = () => {
      const rows = (req.result || []).sort((a, b) => (a.created_at || '').localeCompare(b.created_at || ''));
      resolve(rows);
    };
    req.onerror = () => reject(req.error);
  });
}

export async function removeMutation(clientMutationId) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('outbox', 'readwrite');
    tx.objectStore('outbox').delete(clientMutationId);
    tx.oncomplete = () => resolve(true);
    tx.onerror = () => reject(tx.error);
  });
}

export async function clearUserData(userId) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(['snapshots', 'outbox'], 'readwrite');
    const snapStore = tx.objectStore('snapshots');
    const snapReq = snapStore.openCursor();
    snapReq.onsuccess = () => {
      const cursor = snapReq.result;
      if (cursor) {
        if (!userId || cursor.value.user_id === userId) {
          cursor.delete();
        }
        cursor.continue();
      }
    };
    const outboxStore = tx.objectStore('outbox');
    const outReq = outboxStore.openCursor();
    outReq.onsuccess = () => {
      const cursor = outReq.result;
      if (cursor) {
        if (!userId || cursor.value.user_id === userId) {
          cursor.delete();
        }
        cursor.continue();
      }
    };
    tx.oncomplete = () => resolve(true);
    tx.onerror = () => reject(tx.error);
  });
}

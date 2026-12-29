import { apiRequest, ApiError } from './api.js';
import { enqueueMutation, listPendingMutations, removeMutation } from './idb.js';

export async function submitOrQueue({ userId, zoneId, path, method = 'POST', payload, label }) {
  const clientMutationId = payload.client_mutation_id;
  if (!navigator.onLine) {
    await enqueueMutation(userId, {
      client_mutation_id: clientMutationId,
      zone_id: zoneId,
      path,
      method,
      payload,
      label,
    });
    return { status: 'queued_offline', client_mutation_id: clientMutationId };
  }
  try {
    const res = await apiRequest(path, { method, body: payload });
    return { status: 'synced', data: res, client_mutation_id: clientMutationId };
  } catch (err) {
    // Network interruption: retain in local IndexedDB queue instead of losing the farmer's record
    if (!(err instanceof ApiError)) {
      await enqueueMutation(userId, {
        client_mutation_id: clientMutationId,
        zone_id: zoneId,
        path,
        method,
        payload,
        label,
      });
      return { status: 'queued_offline', client_mutation_id: clientMutationId };
    }
    throw err;
  }
}

export async function flushPendingQueue(userId) {
  if (!userId || !navigator.onLine) {
    return { synced: 0, remaining: (await listPendingMutations(userId).catch(() => [])).length, errors: [] };
  }
  const pending = await listPendingMutations(userId);
  let synced = 0;
  const errors = [];
  for (const item of pending) {
    try {
      await apiRequest(item.path, { method: item.method || 'POST', body: item.payload });
      await removeMutation(item.client_mutation_id);
      synced += 1;
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        errors.push({ label: item.label, message: err.message, conflict: true });
      } else if (err instanceof ApiError && err.status >= 400 && err.status < 500 && err.status !== 401) {
        errors.push({ label: item.label, message: err.message });
      } else {
        // Network or 5xx error: stop and retry later
        errors.push({ label: item.label, message: err.message || 'Network interrupted' });
        break;
      }
    }
  }
  const after = await listPendingMutations(userId);
  return { synced, remaining: after.length, errors };
}

export async function hasUnsyncedIrrigationForZone(userId, zoneId) {
  try {
    const items = await listPendingMutations(userId);
    return items.some((i) => i.zone_id === zoneId && String(i.path).includes('/irrigations'));
  } catch {
    return false;
  }
}

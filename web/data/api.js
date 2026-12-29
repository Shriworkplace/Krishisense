export class ApiError extends Error {
  constructor(status, detail) {
    const msg =
      typeof detail === 'string'
        ? detail
        : detail?.action || detail?.code || `Request failed (${status})`;
    super(msg);
    this.status = status;
    this.detail = detail;
    this.code = typeof detail === 'object' ? detail?.code : null;
  }
}

export async function apiRequest(path, { method = 'GET', body = undefined, signal = undefined } = {}) {
  const headers = {};
  const init = {
    method,
    credentials: 'same-origin',
    headers,
    signal,
  };
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(body);
  }
  const resp = await fetch(`/api/v1${path}`, init);
  const contentType = resp.headers.get('content-type') || '';
  const data = contentType.includes('application/json') ? await resp.json().catch(() => null) : null;
  if (!resp.ok) {
    throw new ApiError(resp.status, data?.detail || resp.statusText);
  }
  return data;
}

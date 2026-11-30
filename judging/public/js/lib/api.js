// JSON API client. Errors carry .status, .data and .offline (when the server couldn't be reached).

export async function api(path, { method = 'GET', body, timeout = 15000, keepalive = false } = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeout);
  let res;
  try {
    res = await fetch('/api' + path, {
      method,
      credentials: 'same-origin',
      headers: method === 'GET' ? {} : { 'content-type': 'application/json' },
      body: method === 'GET' ? undefined : JSON.stringify(body ?? {}),
      signal: ctrl.signal,
      keepalive,
      cache: 'no-store',
    });
  } catch {
    const err = new Error("Can't reach the server. Check your connection.");
    err.offline = true;
    throw err;
  } finally {
    clearTimeout(timer);
  }
  let data = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }
  if (!res.ok) {
    const err = new Error(data?.error || `Something went wrong (${res.status}).`);
    err.status = res.status;
    err.data = data;
    err.retry = res.status >= 500 || res.status === 429;
    throw err;
  }
  return data;
}

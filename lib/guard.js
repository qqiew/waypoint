// Waypoint only listens on this machine, but any website open in a browser can
// still send requests to localhost. Only Waypoint's own page may use the API.

/** Why a request must be refused, or null if it is fine. */
export function refusal({ method, headers }, port) {
  const host = headers.host;
  // A foreign name pointed at 127.0.0.1 (DNS rebinding) shows up here.
  if (![`127.0.0.1:${port}`, `localhost:${port}`, `[::1]:${port}`].includes(host)) return 'Unknown host.';
  // Browsers name the page a cross-site request comes from.
  if (headers.origin && headers.origin !== `http://${host}`) return 'Requests from other sites are not allowed.';
  // Another site can't send this content type without asking first, and we never say yes.
  if (method !== 'GET' && method !== 'HEAD' && !/^application\/json\b/i.test(headers['content-type'] || '')) return 'Requests must be JSON.';
  return null;
}

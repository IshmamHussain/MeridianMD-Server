const store = new Map();
const MAX_ENTRIES = 120;

export function getCached(key) {
  const entry = store.get(key);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    store.delete(key);
    return null;
  }
  return entry.value;
}

export function setCached(key, value, ttlMs = 60_000) {
  if (store.size >= MAX_ENTRIES) {
    const oldestKey = store.keys().next().value;
    if (oldestKey !== undefined) store.delete(oldestKey);
  }
  store.set(key, { value, expiresAt: Date.now() + ttlMs });
}

export function invalidateCache(prefix = '') {
  if (!prefix) {
    store.clear();
    return;
  }
  for (const key of store.keys()) {
    if (key.startsWith(prefix)) {
      store.delete(key);
    }
  }
}

/**
 * Sets Edge CDN Cache-Control headers for public read-only endpoints on Vercel Edge / Cloudflare.
 */
export function cdnCache(sMaxAge = 60, staleWhileRevalidate = 300, browserMaxAge = 15) {
  return (_req, res, next) => {
    const headerValue = `public, max-age=${browserMaxAge}, s-maxage=${sMaxAge}, stale-while-revalidate=${staleWhileRevalidate}`;
    res.setHeader('Cache-Control', headerValue);
    res.setHeader('CDN-Cache-Control', `public, s-maxage=${sMaxAge}, stale-while-revalidate=${staleWhileRevalidate}`);
    res.setHeader('Vercel-CDN-Cache-Control', `public, s-maxage=${sMaxAge}, stale-while-revalidate=${staleWhileRevalidate}`);
    next();
  };
}

/**
 * Prevents shared CDN caching of authenticated / sensitive user responses.
 */
export function noStoreCache(_req, res, next) {
  res.setHeader('Cache-Control', 'private, no-store, max-age=0');
  next();
}

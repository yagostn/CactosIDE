const DEFAULT_WINDOW_MS = 60_000;
const DEFAULT_MAX_REQUESTS = 120;
const DEFAULT_MAX_ENTRIES = 5_000;

export function createRateLimiter({
  windowMs = DEFAULT_WINDOW_MS,
  maxRequests = DEFAULT_MAX_REQUESTS,
  maxEntries = DEFAULT_MAX_ENTRIES,
} = {}) {
  if (!Number.isSafeInteger(windowMs) || windowMs < 1)
    throw new TypeError('windowMs deve ser um inteiro positivo.');
  if (!Number.isSafeInteger(maxRequests) || maxRequests < 1)
    throw new TypeError('maxRequests deve ser um inteiro positivo.');
  if (!Number.isSafeInteger(maxEntries) || maxEntries < 1)
    throw new TypeError('maxEntries deve ser um inteiro positivo.');

  const entries = new Map();
  let activeBucket = null;

  return (address, now = Date.now()) => {
    const bucket = Math.floor(now / windowMs);
    if (bucket !== activeBucket) {
      for (const [key, entry] of entries) {
        if (entry.bucket !== bucket) entries.delete(key);
      }
      activeBucket = bucket;
    }

    const addressKey = `client:${String(address || 'unknown')}:${bucket}`;
    const overflowKey = `overflow:${bucket}`;
    const key = entries.has(addressKey) || entries.size < maxEntries - 1 ? addressKey : overflowKey;
    const entry = entries.get(key);
    const count = (entry?.count ?? 0) + 1;
    entries.set(key, { bucket, count });

    return {
      allowed: count <= maxRequests,
      remaining: Math.max(0, maxRequests - count),
      retryAfterSeconds: Math.max(1, Math.ceil(((bucket + 1) * windowMs - now) / 1000)),
    };
  };
}

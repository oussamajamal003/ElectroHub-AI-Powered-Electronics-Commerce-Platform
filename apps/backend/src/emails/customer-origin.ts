const CANONICAL_PRODUCTION_ORIGIN = 'https://electrohub-commerce.vercel.app';
const LOOPBACK_ORIGINS = new Set(['localhost', '127.0.0.1']);

export function resolveCustomerEmailOrigin(
  source: NodeJS.ProcessEnv = process.env,
): string | null {
  if (source.NODE_ENV === 'production') {
    return CANONICAL_PRODUCTION_ORIGIN;
  }
  const candidate = source.COMMERCE_EMAIL_ORIGIN?.trim() || source.FRONTEND_URL?.trim();
  if (!candidate) return null;

  try {
    const url = new URL(candidate);
    if (url.username || url.password || url.search || url.hash) return null;
    if (url.pathname !== '/' && url.pathname !== '') return null;
    if (url.protocol === 'https:') return url.origin;
    if (url.protocol === 'http:' && LOOPBACK_ORIGINS.has(url.hostname)) return url.origin;
  } catch {
    return null;
  }
  return null;
}


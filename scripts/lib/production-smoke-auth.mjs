const CUSTOMER_REFRESH_COOKIE = 'electrohub_customer_refresh';

export function customerRefreshCookie(headers) {
  const setCookies = typeof headers.getSetCookie === 'function'
    ? headers.getSetCookie()
    : [headers.get('set-cookie')].filter(Boolean);
  const cookie = setCookies
    .map((value) => value.split(';', 1)[0])
    .find((value) => value.startsWith(`${CUSTOMER_REFRESH_COOKIE}=`));

  if (!cookie || cookie.length === CUSTOMER_REFRESH_COOKIE.length + 1) return null;
  return cookie;
}

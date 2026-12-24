/**
 * This instance's own address, for a link that leaves it. APP_URL when the
 * deployment says so; otherwise the host the request came in on, which is
 * right for an instance tried out at localhost:<port> before APP_URL is set.
 * `fallback` is for a request that names no host.
 */
export function instanceUrlOf(headers: Pick<Headers, "get">, fallback = "http://localhost:3000"): string {
  const fromEnv = process.env.APP_URL?.replace(/\/+$/, "");
  if (fromEnv) return fromEnv;
  const host = headers.get("x-forwarded-host") ?? headers.get("host");
  if (!host) return fallback;
  const proto = headers.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  return `${proto}://${host}`;
}

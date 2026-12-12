/**
 * TRUST_PROXY: empty/false (default) = ignore X-Forwarded-For (request.ip is the socket peer, so IP rate limits
 * cannot be spoofed); an integer N = trust N proxy hops; otherwise a comma separated list of proxy IPs/CIDRs.
 * `true` (trust everything) is rejected: it would let any client choose its own rate-limit identity.
 */
export function parseTrustProxy(raw: string | undefined): boolean | number | string[] {
  const v = (raw ?? '').trim();
  if (!v || v === 'false') return false;
  if (v === 'true') throw new Error('TRUST_PROXY=true is not allowed; specify hop count or proxy addresses');
  if (/^\d+$/.test(v)) return Number(v);
  return v.split(',').map((x) => x.trim()).filter(Boolean);
}

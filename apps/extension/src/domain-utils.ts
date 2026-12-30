/**
 * Reduces a browser tab URL locally to an approved lowercase hostname and immediately discards
 * protocol, path, query string, fragment, port, credentials, and title.
 * Returns null for unapproved hosts or non-HTTP(S) URLs.
 */
export function extractApprovedHostname(
  rawUrl: string | undefined | null,
  permittedHosts: readonly string[],
): string | null {
  if (!rawUrl || permittedHosts.length === 0) return null;
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return null;
  }
  const hostname = parsed.hostname.trim().toLowerCase();
  if (!hostname) return null;

  const allowedSet = new Set(permittedHosts.map((h) => h.trim().toLowerCase()));
  return allowedSet.has(hostname) ? hostname : null;
}

export function buildOriginPatterns(permittedHosts: readonly string[]): string[] {
  const out: string[] = [];
  for (const h of permittedHosts) {
    const clean = h.trim().toLowerCase();
    if (/^[a-z0-9.-]+$/.test(clean)) {
      out.push(`https://${clean}/*`);
    }
  }
  return out;
}

export async function computeChallengeHmacHex(
  profileToken: string,
  challenge: string,
): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(profileToken),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(challenge));
  return Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

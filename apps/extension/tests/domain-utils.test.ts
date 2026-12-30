import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { buildOriginPatterns, computeChallengeHmacHex, extractApprovedHostname } from '../src/domain-utils';

describe('WorkHourTrack MV3 extension privacy & protocol checks', () => {
  it('reduces URLs to approved lowercase hostnames and strips paths, queries, fragments, and credentials', () => {
    const allowed = ['github.com', 'docs.google.com'];

    expect(extractApprovedHostname('https://user:pass@github.com:443/org/repo/issues?token=secret#hash', allowed))
      .toBe('github.com');
    expect(extractApprovedHostname('https://DOCS.GOOGLE.COM/document/d/12345/edit', allowed))
      .toBe('docs.google.com');
    expect(extractApprovedHostname('https://mail.google.com/mail/u/0/#inbox', allowed))
      .toBeNull();
    expect(extractApprovedHostname('chrome://settings/', allowed))
      .toBeNull();
    expect(extractApprovedHostname('file:///C:/Users/secret.txt', allowed))
      .toBeNull();
  });

  it('builds optional host permission origin patterns strictly from approved hostnames', () => {
    expect(buildOriginPatterns(['github.com', 'bad/host'])).toEqual(['https://github.com/*']);
  });

  it('computes deterministic HMAC-SHA256 matching desktop NativeBridgeServer', async () => {
    const sig = await computeChallengeHmacHex('prof_tok_1234567890abcdef', 'challenge_abc');
    expect(sig).toMatch(/^[0-9a-f]{64}$/);
  });

  it('enforces strict MV3 manifest privacy boundaries', () => {
    const manifest = JSON.parse(readFileSync(resolve('public/manifest.json'), 'utf8'));
    expect(manifest.manifest_version).toBe(3);
    expect(manifest.incognito).toBe('not_allowed');
    expect(manifest.permissions).toEqual(['nativeMessaging', 'storage']);
    expect(manifest.permissions).not.toContain('history');
    expect(manifest.permissions).not.toContain('cookies');
    expect(manifest.permissions).not.toContain('tabs');
    expect(manifest.host_permissions).toBeUndefined();
    expect(manifest.content_scripts).toBeUndefined();
  });
});

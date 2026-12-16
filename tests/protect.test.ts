import { describe, expect, it } from 'vitest';
import { createHash, createHmac, pbkdf2Sync } from 'node:crypto';
import { hmacSha256, keyFits, pbkdf2Js, protect, sanitizeProtection, sha256, sign, unlock } from '../src/app/protect.ts';
import { emptyDiagram, validateDiagram, type Diagram } from '../src/app/model.ts';

const enc = (s: string) => new TextEncoder().encode(s);
const hex = (b: Uint8Array) => Buffer.from(b).toString('hex');

function sample(): Diagram {
  return {
    ...emptyDiagram('Payments'),
    nodes: [
      { id: 'a', type: 'icon', x: 0, y: 0, w: 48, h: 48, label: 'API', iconRef: 'aws/service/aws-lambda', parentId: null },
      { id: 'b', type: 'icon', x: 200, y: 0, w: 48, h: 48, label: 'DB', iconRef: 'aws/service/aws-lambda', parentId: null },
    ],
    edges: [{ id: 'e', from: 'a', to: 'b' }],
  };
}

describe('hash functions match the standard ones', () => {
  it('SHA-256, HMAC-SHA256 and PBKDF2 agree with Node crypto', () => {
    for (const s of ['', 'abc', 'x'.repeat(55), 'x'.repeat(56), 'x'.repeat(64), 'é'.repeat(300)]) {
      expect(hex(sha256(enc(s)))).toBe(createHash('sha256').update(s).digest('hex'));
      expect(hex(hmacSha256(enc('k'.repeat(s.length % 90)), enc(s)))).toBe(createHmac('sha256', 'k'.repeat(s.length % 90)).update(s).digest('hex'));
    }
    expect(hex(pbkdf2Js(enc('pässword'), enc('salt'), 1500, 64))).toBe(pbkdf2Sync('pässword', 'salt', 1500, 64, 'sha256').toString('hex'));
  });
});

describe('edit password', () => {
  it('unlocks with the right password only, and never stores the password', async () => {
    const d = sample();
    const { protection, key } = await protect(d, 'correct horse', 2000);
    d.protection = protection;
    expect(JSON.stringify(d)).not.toContain('correct horse');
    expect(keyFits(d, key)).toBe(true);
    expect(await unlock(d, 'wrong')).toBeNull();
    const ok = await unlock(d, 'correct horse');
    expect(ok?.intact).toBe(true);
    expect(keyFits(d, ok!.key)).toBe(true);
  });

  it('survives saving and reopening, and keeps its signature', async () => {
    const d = sample();
    const { protection } = await protect(d, 'pw1234', 2000);
    d.protection = protection;
    const reopened = validateDiagram(JSON.parse(JSON.stringify(d, null, 1)));
    expect(reopened.protection).toEqual(protection);
    expect((await unlock(reopened, 'pw1234'))?.intact).toBe(true);
  });

  it('shows when the file was changed without the password', async () => {
    const d = sample();
    const { protection } = await protect(d, 'pw1234', 2000);
    d.protection = protection;
    const tampered = validateDiagram(JSON.parse(JSON.stringify(d)));
    tampered.nodes[0].label = 'Changed in Notepad';
    expect((await unlock(tampered, 'pw1234'))?.intact).toBe(false);
  });

  it('re-signing after an edit made with the password keeps it intact', async () => {
    const d = sample();
    const { protection, key } = await protect(d, 'pw1234', 2000);
    d.protection = protection;
    d.nodes[1].x += 50;
    d.protection.mac = sign(key, d);
    expect((await unlock(validateDiagram(JSON.parse(JSON.stringify(d))), 'pw1234'))?.intact).toBe(true);
  });

  it('drops a malformed protection record when loading', () => {
    expect(sanitizeProtection({ v: 1, kdf: 'PBKDF2-SHA256', iterations: 5, salt: 'AAAA', check: 'x', mac: 'y' })).toBeUndefined();
    expect(sanitizeProtection('nope')).toBeUndefined();
    expect(validateDiagram({ ...sample(), protection: { v: 2 } }).protection).toBeUndefined();
  });
});

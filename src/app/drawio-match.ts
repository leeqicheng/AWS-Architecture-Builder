/**
 * Maps draw.io AWS shape names (e.g. `mxgraph.aws4.lambda_function`,
 * `resIcon=mxgraph.aws4.lambda`) onto icons of the installed official package.
 *
 * Matching is name-based against the generated catalogue (no hardcoded list
 * of AWS services), so a newer icon package is picked up automatically. Only
 * exact normalised matches are accepted; anything else is reported as
 * unmapped rather than guessed.
 */
import type { IconEntry, IconKind } from '../icon-library/core/types.ts';

/** Lower-case words, vendor prefixes and noise words removed. */
export function matchKey(s: string): string {
  return s
    .toLowerCase()
    .replace(/^mxgraph\.aws\d*\./, '')
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .split(' ')
    .filter((w) => w && w !== 'amazon' && w !== 'aws')
    .join(' ');
}

/** Spelled-out vs abbreviated forms used inconsistently between draw.io and the package. */
const SPELLINGS: Array<[RegExp, string]> = [
  [/\belastic file system\b/, 'efs'],
  [/\bs3\b/, 'simple storage service'],
  [/^(generic|traditional) /, ''],
];

/** Variant spellings draw.io uses for the same thing. */
function variants(key: string): string[] {
  const out = new Set([key]);
  for (const [re, to] of SPELLINGS) if (re.test(key)) out.add(key.replace(re, to).trim());
  const strip = (re: RegExp) => {
    for (const k of [...out]) {
      const v = k.replace(re, '').trim();
      if (v) out.add(v);
    }
  };
  strip(/ (resource|resources)$/);
  strip(/ (icon|2|alt)$/);
  strip(/(?<=[a-z])\d+$/); // draw.io version suffixes: instance2, documents3, shield2
  strip(/ (light|dark)$/);
  for (const k of [...out]) out.add(k.replace(/\bservice\b/g, '').replace(/\s+/g, ' ').trim());
  return [...out].filter(Boolean);
}

export interface MatchResult {
  icon: IconEntry;
  /** How the match was made, for the import report. */
  via: 'name' | 'alias' | 'approximate';
}

export class AwsIconMatcher {
  private readonly byKey = new Map<string, IconEntry[]>();
  private readonly byAlias = new Map<string, IconEntry[]>();
  private readonly bySuffix = new Map<string, IconEntry[]>();
  private readonly tokenSets: Array<{ icon: IconEntry; tokens: Set<string> }> = [];

  constructor(icons: Iterable<IconEntry>) {
    for (const icon of icons) {
      if (icon.status === 'legacy') continue;
      const keys = new Set<string>();
      for (const s of [icon.name, icon.fullName, icon.resource, icon.sourceName.replace(/^(Arch|Res|Arch-Category)[_-]/, '')]) {
        if (s) keys.add(matchKey(s));
      }
      if (icon.service && icon.resource) keys.add(matchKey(`${icon.service} ${icon.resource}`));
      for (const k of keys) {
        push(this.byKey, k, icon);
        this.tokenSets.push({ icon, tokens: new Set(k.split(' ')) });
      }
      // Last id segment, e.g. `aws-iot.thing.bank` -> "bank".
      const tail = icon.id.split('/').pop()!.split('.');
      if (tail.length > 1) push(this.bySuffix, matchKey(tail[tail.length - 1]), icon);
      for (const a of icon.aliases) push(this.byAlias, matchKey(a), icon);
    }
  }

  /**
   * @param names candidate names, most specific first (shape name, title, label)
   * @param prefer kinds to prefer when several icons share a name
   */
  match(names: Array<string | undefined>, prefer: IconKind[]): MatchResult | null {
    const r = this.find(names, prefer);
    // A resource matched for a draw.io *service* shape: use the service icon of the same service.
    if (r && prefer[0] === 'service' && r.icon.kind !== 'service' && r.icon.service) {
      const svc = this.byKey.get(matchKey(r.icon.service))?.find((i) => i.kind === 'service');
      if (svc) return { icon: svc, via: r.via };
    }
    return r;
  }

  private find(names: Array<string | undefined>, prefer: IconKind[]): MatchResult | null {
    // "Generic database", "Traditional server": the package's general (non-service) icons.
    if (names.some((n) => n && /^(generic|traditional)[ _]/i.test(n))) prefer = ['general', ...prefer.filter((k) => k !== 'general')];
    const rank = (i: IconEntry) => {
      const r = prefer.indexOf(i.kind);
      return r < 0 ? prefer.length : r;
    };
    /** The single best-ranked icon, or undefined when the best rank is shared (ambiguous). */
    const unique = (list: Iterable<IconEntry> | undefined) => {
      const l = [...(list ?? [])];
      if (!l.length) return undefined;
      const best = Math.min(...l.map(rank));
      const top = l.filter((i) => rank(i) === best);
      return top.length === 1 ? top[0] : undefined;
    };
    const keys = [
      ...new Set(
        names
          .filter((n): n is string => !!n?.trim())
          .flatMap((n) => [n, n.replace(/\([^)]*\)/g, ' '), ...[...n.matchAll(/\(([^)]*)\)/g)].map((m) => m[1])])
          .flatMap((n) => variants(matchKey(n))),
      ),
    ];
    // Same-named icons of different services (e.g. "Lambda Function" of AWS Lambda and of
    // AWS IoT): prefer the one whose service shares the most words with the draw.io name.
    const qWords = new Set(keys.flatMap((k) => k.split(' ')));
    const overlap = (i: IconEntry) => (i.service ? matchKey(i.service).split(' ').filter((w) => qWords.has(w)).length : 0);
    // A name shared by icons of several services that the draw.io name cannot tell
    // apart (e.g. "Instance": EC2, Aurora, RDS) is ambiguous: no guess is made.
    for (const k of keys) {
      const list = this.byKey.get(k);
      if (!list?.length) continue;
      const sorted = [...list].sort((a, b) => rank(a) - rank(b) || overlap(b) - overlap(a));
      const [a, b] = sorted;
      if (b && rank(a) === rank(b) && overlap(a) === overlap(b) && a.service !== b.service) continue;
      return { icon: a, via: 'name' };
    }
    for (const k of keys) {
      const hit = unique(this.byAlias.get(k));
      if (hit) return { icon: hit, via: 'alias' };
    }
    for (const k of keys) {
      const list = this.bySuffix.get(k);
      if (list?.length === 1) return { icon: list[0], via: 'approximate' };
    }
    // Every word of the draw.io name appears in exactly one icon name that has
    // at most one extra word (e.g. "SageMaker Canvas" -> "SageMaker AI Canvas").
    for (const k of keys) {
      const q = k.split(' ');
      if (q.length < 2) continue;
      const hit = unique(new Set(this.tokenSets.filter((t) => t.tokens.size <= q.length + 1 && q.every((w) => t.tokens.has(w))).map((t) => t.icon)));
      if (hit) return { icon: hit, via: 'approximate' };
    }
    // EC2 instance-type shapes (c5, m6g, ...): the package has one generic instance icon.
    if (keys.some((k) => /(^| )instance$/.test(k) && !/\b(db|rds|aurora)\b/.test(k))) {
      const hit = this.byKey.get('ec2 instance')?.[0];
      if (hit) return { icon: hit, via: 'approximate' };
    }
    return null;
  }
}

function push<K, V>(m: Map<K, V[]>, k: K, v: V): void {
  const l = m.get(k);
  if (l) {
    if (!l.includes(v)) l.push(v);
  } else m.set(k, [v]);
}

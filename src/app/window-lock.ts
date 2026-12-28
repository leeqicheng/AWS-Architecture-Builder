/**
 * Two windows of the app on one site share browser storage. Only one of them may
 * write the autosaved tabs, or they silently overwrite each other's: the first
 * to take a Web Lock owns autosave, and the next in line takes over when it closes.
 *
 * Pages served over plain http (an intranet SharePoint) have no Web Locks. There
 * the owner keeps a time-stamped note in localStorage, and another window takes
 * over once the note is removed or nobody answers for it.
 */
const LOCK = 'awsab-autosave';
/** The owner's `{ id, t }`, and the question another window asks before giving up on it. */
export const BEAT_KEY = 'awsab.autosaveOwner';
const PING_KEY = 'awsab.autosavePing';

/** The part of `navigator.locks` used here. */
export interface Locks {
  request(name: string, options: { ifAvailable?: boolean }, callback: (lock: unknown) => unknown): Promise<unknown>;
}

/** What the localStorage fallback uses; all of it can be replaced in tests. */
export interface Heartbeat {
  storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null;
  /** The window, for its `storage`, `pagehide` and `pageshow` events. */
  page: { addEventListener(type: string, listener: (e: { key?: string | null }) => void): void } | null;
  now: () => number;
  /** How often the owner renews its note and the others look at it. */
  beatMs: number;
  /** A note older than this is questioned. */
  staleMs: number;
  /** A claim waits a random time in this range before it counts, so that two windows cannot both win. */
  settleMs: [number, number];
  /** How long a quiet owner has to answer. */
  answerMs: number;
}

function browserDefaults(): Heartbeat {
  let storage: Heartbeat['storage'] = null;
  try {
    storage = globalThis.localStorage ?? null;
  } catch {
    /* blocked by the browser's settings */
  }
  return {
    storage,
    page: (globalThis.window as unknown as Heartbeat['page']) ?? null,
    now: () => Date.now(),
    beatMs: 2000,
    staleMs: 6000,
    settleMs: [50, 250],
    answerMs: 250,
  };
}

/** Ownership by a note in localStorage. Unlike a lock it can be lost, so `false` may follow `true`. */
function heartbeat(onChange: (owner: boolean) => void, o: Heartbeat): void {
  const { storage } = o;
  if (!storage) return onChange(true);
  const id = `${Math.random().toString(36).slice(2)}-${o.now().toString(36)}`;
  let owner: boolean | undefined;
  let claiming = false;
  let away = false;
  let broken = false;
  const tell = (value: boolean) => {
    if (owner === value) return;
    owner = value;
    onChange(value);
  };
  /** Storage that fails leaves no way to tell: own autosave, as a browser without it does. */
  const guard = (fn: () => void) => () => {
    if (broken) return;
    try {
      fn();
    } catch {
      broken = true;
      tell(true);
    }
  };
  const later = (fn: () => void, ms: number) => void setTimeout(guard(fn), ms);
  const note = () => JSON.stringify({ id, t: o.now() });
  const holder = (): { id: string; t: number } | null => {
    const raw = storage.getItem(BEAT_KEY);
    try {
      const v = JSON.parse(raw ?? 'null');
      return typeof v?.id === 'string' && typeof v.t === 'number' ? v : null;
    } catch {
      return null;
    }
  };
  const othersIsFresh = (b: { id: string; t: number } | null) => !!b && b.id !== id && Math.abs(o.now() - b.t) < o.staleMs;

  const claim = () => {
    storage.setItem(BEAT_KEY, note());
    const [min, max] = o.settleMs;
    later(() => {
      claiming = false;
      tell(holder()?.id === id);
    }, min + Math.random() * (max - min));
  };

  const check = () => {
    if (claiming || away) return;
    const b = holder();
    if (owner) {
      // Another window took over while this one was asleep: step back.
      if (b && b.id !== id) tell(false);
      else storage.setItem(BEAT_KEY, note());
      return;
    }
    if (othersIsFresh(b)) return tell(false);
    claiming = true;
    if (!b || b.id === id) return claim();
    // Quiet for too long. A window in the background has its timers slowed down, but still hears this.
    storage.setItem(PING_KEY, note());
    later(() => {
      if (!othersIsFresh(holder())) return claim();
      claiming = false;
      tell(false);
    }, o.answerMs);
  };

  o.page?.addEventListener('storage', (e) =>
    guard(() => {
      if (e.key === PING_KEY) {
        if (owner && !away && holder()?.id === id) storage.setItem(BEAT_KEY, note());
      } else if (e.key === BEAT_KEY || e.key === null) check();
    })(),
  );
  // Closing or reloading: hand over at once instead of letting the note go stale.
  o.page?.addEventListener('pagehide', () =>
    guard(() => {
      away = true;
      if (holder()?.id === id) storage.removeItem(BEAT_KEY);
    })(),
  );
  o.page?.addEventListener('pageshow', () => {
    away = false;
    guard(check)();
  });

  const loop = () =>
    later(() => {
      check();
      loop();
    }, o.beatMs);
  guard(check)();
  loop();
}

/** Held for the life of the page: the lock is released when the window closes. */
const forever = () => new Promise<never>(() => {});

/**
 * Reports whether this window owns autosave: once with the first answer, and
 * again whenever that changes. With Web Locks the only change is from `false`
 * to `true`. Without them the localStorage note above is used, and without that
 * either the window owns autosave.
 */
export function claimAutosave(
  onChange: (owner: boolean) => void,
  locks: Locks | null | undefined = globalThis.navigator?.locks as Locks | undefined,
  fallback: Partial<Heartbeat> = {},
): void {
  const useNote = () => heartbeat(onChange, { ...browserDefaults(), ...fallback });
  if (!locks) return useNote();
  let answered = false;
  const answer = (owner: boolean) => {
    answered = true;
    onChange(owner);
  };
  const failed = () => {
    if (!answered) useNote();
  };
  try {
    locks
      .request(LOCK, { ifAvailable: true }, (lock) => {
        answer(!!lock);
        if (lock) return forever();
        // Wait in line for the window that has it to close.
        locks.request(LOCK, {}, () => (answer(true), forever())).catch(() => undefined);
        return undefined;
      })
      .catch(failed);
  } catch {
    failed();
  }
}

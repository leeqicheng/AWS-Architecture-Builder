import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BEAT_KEY, claimAutosave, type Heartbeat, type Locks } from '../src/app/window-lock.ts';

/** One lock shared by several windows; `close` ends the holder's page. */
function fakeLocks() {
  const queue: Array<() => void> = [];
  let held = false;
  const locks: Locks = {
    request: (_name, options, callback) =>
      new Promise((resolve) => {
        const grant = () => {
          held = true;
          resolve(callback({}));
        };
        if (!held) grant();
        else if (options.ifAvailable) resolve(callback(null));
        else queue.push(grant);
      }),
  };
  const close = () => {
    held = false;
    queue.shift()?.();
  };
  return { locks, close };
}

describe('autosave ownership between windows', () => {
  it('goes to the first window, then to the next when it closes', () => {
    const { locks, close } = fakeLocks();
    const first: boolean[] = [];
    const second: boolean[] = [];
    claimAutosave((o) => first.push(o), locks);
    claimAutosave((o) => second.push(o), locks);
    expect(first).toEqual([true]);
    expect(second).toEqual([false]);
    close();
    expect(second).toEqual([false, true]);
  });

  it('owns autosave where neither Web Locks nor storage can be used', async () => {
    const answers: boolean[] = [];
    const none = { storage: null };
    claimAutosave((o) => answers.push(o), null, none);
    claimAutosave((o) => answers.push(o), { request: () => Promise.reject(new Error('SecurityError')) }, none);
    claimAutosave((o) => answers.push(o), {
      request: () => {
        throw new Error('not allowed');
      },
    }, none);
    await new Promise((r) => setTimeout(r));
    expect(answers).toEqual([true, true, true]);
  });
});

/** localStorage shared by several windows, each of which can freeze or vanish. */
function site() {
  const data = new Map<string, string>();
  const windows: Array<{ listeners: Record<string, Array<(e: { key?: string }) => void>>; frozen: boolean }> = [];
  const open = (options: Partial<Heartbeat> = {}) => {
    const win = { listeners: {} as Record<string, Array<(e: { key?: string }) => void>>, frozen: false };
    windows.push(win);
    // Other windows hear of a change a moment later; the writer does not.
    const changed = (key: string) =>
      setTimeout(() => windows.forEach((w) => w !== win && !w.frozen && w.listeners.storage?.forEach((f) => f({ key }))), 0);
    const answers: boolean[] = [];
    claimAutosave((o) => answers.push(o), null, {
      storage: {
        getItem: (k) => (win.frozen ? null : (data.get(k) ?? null)),
        setItem: (k, v) => void (win.frozen || (data.set(k, v), changed(k))),
        removeItem: (k) => void (win.frozen || (data.delete(k), changed(k))),
      },
      page: { addEventListener: (type, f) => void (win.listeners[type] ??= []).push(f) },
      ...options,
    });
    return {
      answers,
      crash: () => void (win.frozen = true),
      thaw: () => void (win.frozen = false),
      close: () => {
        win.listeners.pagehide?.forEach((f) => f({}));
        win.frozen = true;
      },
    };
  };
  return { data, open };
}

describe('autosave ownership without Web Locks', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());
  const wait = (ms: number) => vi.advanceTimersByTime(ms);

  it('goes to the first window; a second waits while the first is alive', () => {
    const s = site();
    const first = s.open();
    expect(first.answers).toEqual([]);
    wait(300);
    expect(first.answers).toEqual([true]);
    const second = s.open();
    expect(second.answers).toEqual([false]);
    wait(60_000);
    expect(first.answers).toEqual([true]);
    expect(second.answers).toEqual([false]);
  });

  it('passes to the second window when the first stops renewing its note', () => {
    const s = site();
    const first = s.open();
    wait(300);
    const second = s.open();
    first.crash();
    wait(4000);
    expect(second.answers).toEqual([false]);
    wait(6000);
    expect(second.answers).toEqual([false, true]);
  });

  it('passes at once when the first window closes and removes its note', () => {
    const s = site();
    const first = s.open();
    wait(300);
    const second = s.open();
    first.close();
    wait(300);
    expect(second.answers).toEqual([false, true]);
  });

  it('gives exactly one owner to windows starting together', () => {
    const s = site();
    const all = [s.open(), s.open(), s.open()];
    wait(10_000);
    expect(all.map((w) => w.answers.at(-1)).filter(Boolean)).toHaveLength(1);
    expect(all.every((w) => w.answers.length === 1)).toBe(true);
  });

  it('asks a quiet owner before replacing it, as background windows have slow timers', () => {
    const s = site();
    const first = s.open({ beatMs: 60_000 });
    wait(300);
    const second = s.open();
    wait(30_000);
    expect(first.answers).toEqual([true]);
    expect(second.answers).toEqual([false]);
  });

  it('makes a window that slept through a takeover step back', () => {
    const s = site();
    const first = s.open();
    wait(300);
    const second = s.open();
    first.crash();
    wait(10_000);
    first.thaw();
    wait(3000);
    expect(first.answers).toEqual([true, false]);
    expect(second.answers).toEqual([false, true]);
  });

  it('owns autosave when storage throws', () => {
    const answers: boolean[] = [];
    const fail = () => {
      throw new Error('denied');
    };
    claimAutosave((o) => answers.push(o), null, { storage: { getItem: fail, setItem: fail, removeItem: fail } });
    wait(10_000);
    expect(answers).toEqual([true]);
  });

  it('ignores a damaged note', () => {
    const s = site();
    s.data.set(BEAT_KEY, 'not json');
    const first = s.open();
    wait(300);
    expect(first.answers).toEqual([true]);
  });
});

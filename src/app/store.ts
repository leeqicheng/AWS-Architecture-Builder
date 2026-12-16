/**
 * Local persistence (no server): IndexedDB for the installed icon library and
 * custom icons and the autosaved diagram, localStorage for small UI state.
 */
import type { CustomIcon, InstalledLibrary } from '../icon-library/library.ts';

const DB_NAME = 'aws-architecture-builder';
const DB_VERSION = 1;

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') return reject(new Error('IndexedDB unavailable'));
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv');
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function kv<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest): Promise<T> {
  const db = await openDb();
  return new Promise<T>((resolve, reject) => {
    try {
      const tx = db.transaction('kv', mode);
      const req = fn(tx.objectStore('kv'));
      tx.oncomplete = () => {
        db.close();
        resolve(req.result as T);
      };
      tx.onabort = () => {
        db.close();
        reject(tx.error ?? new Error('Storage transaction aborted'));
      };
    } catch (err) {
      db.close();
      reject(err);
    }
  });
}

export const db = {
  get: <T>(key: string) => kv<T | undefined>('readonly', (s) => s.get(key)).catch(() => undefined),
  set: (key: string, value: unknown) => kv<void>('readwrite', (s) => s.put(value, key)),
  del: (key: string) => kv<void>('readwrite', (s) => s.delete(key)),
};

export async function loadInstalledOverride(): Promise<InstalledLibrary | undefined> {
  return db.get<InstalledLibrary>('installed-library');
}
export async function saveInstalledOverride(lib: InstalledLibrary): Promise<void> {
  await db.set('installed-library', lib);
}
export async function clearInstalledOverride(): Promise<void> {
  await db.del('installed-library');
}
export async function loadCustomIcons(): Promise<CustomIcon[]> {
  return (await db.get<CustomIcon[]>('custom-icons')) ?? [];
}
export async function saveCustomIcons(icons: CustomIcon[]): Promise<void> {
  await db.set('custom-icons', icons);
}

function lsGet<T>(key: string, dflt: T): T {
  try {
    const v = localStorage.getItem(key);
    return v ? (JSON.parse(v) as T) : dflt;
  } catch {
    return dflt;
  }
}
function lsSet(key: string, v: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(v));
  } catch {
    /* quota or privacy mode: ignore */
  }
}

export const prefs = {
  favourites: () => lsGet<string[]>('awsab.favourites', []),
  setFavourites: (v: string[]) => lsSet('awsab.favourites', v),
  recent: () => lsGet<string[]>('awsab.recent', []),
  seenVersion: () => lsGet<string>('awsab.seenVersion', ''),
  setSeenVersion: (v: string) => lsSet('awsab.seenVersion', v),
  pushRecent: (id: string) => {
    const r = [id, ...lsGet<string[]>('awsab.recent', []).filter((x) => x !== id)].slice(0, 40);
    lsSet('awsab.recent', r);
  },
};

/** Tabs open in the editor, restored on the next visit. Each tab's diagram is stored on its own. */
export interface Workspace {
  tabs: string[];
  active: string;
  /** Tabs with changes not yet saved to a file. */
  unsaved?: string[];
  /** The file each tab was opened from or last saved as, so Save keeps that name. */
  files?: Record<string, string>;
}

const tabKey = (id: string) => `diagram:${id}`;

/** The diagrams of the open tabs, in order, and which one was showing. Falls back to the single draft of earlier versions. */
export async function loadWorkspace(): Promise<{ tabs: Array<{ id: string; diagram: unknown; unsaved?: boolean; fileName?: string }>; active: string } | null> {
  const ws = await db.get<Workspace>('workspace');
  if (ws && Array.isArray(ws.tabs) && ws.tabs.length) {
    const tabs: Array<{ id: string; diagram: unknown; unsaved?: boolean; fileName?: string }> = [];
    const files = ws.files && typeof ws.files === 'object' ? ws.files : {};
    const unsaved = new Set(Array.isArray(ws.unsaved) ? ws.unsaved : []);
    for (const id of ws.tabs) {
      if (typeof id !== 'string') continue;
      const diagram = await db.get<unknown>(tabKey(id));
      const fileName = typeof files[id] === 'string' ? files[id] : undefined;
      if (diagram) tabs.push({ id, diagram, unsaved: unsaved.has(id), ...(fileName ? { fileName } : {}) });
    }
    if (tabs.length) return { tabs, active: typeof ws.active === 'string' ? ws.active : tabs[0].id };
  }
  const draft = (await db.get<unknown>('diagram')) ?? lsGet<unknown>('awsab.diagram', null);
  return draft ? { tabs: [{ id: 'tab-1', diagram: draft }], active: 'tab-1' } : null;
}

export function saveTab(id: string, json: string): Promise<void> {
  return db.set(tabKey(id), JSON.parse(json));
}

export function deleteTab(id: string): Promise<void> {
  return db.del(tabKey(id));
}

export async function saveWorkspace(ws: Workspace): Promise<void> {
  await db.set('workspace', ws);
  // The single draft of earlier versions now lives in a tab.
  await db.del('diagram');
}

/**
 * IndexedDB Database Initialization and Helpers
 *
 * Low-level database operations: opening the database, schema creation,
 * migrations, and IDBRequest helpers.
 */

import type { LibraryContent, LibraryItemMeta, LibraryItemId } from './types';
import { getExtension, makeUniqueName, ROOT_FOLDER_ID } from './utils';

export const DB_NAME = 'kaya-library';
/**
 * v2:
 * - Root items use `parentId: ROOT_FOLDER_ID` (`''`) instead of `null`.
 *   IndexedDB does not index null keys, so those rows never appeared in the
 *   `parentId` index.
 * - `items` is split into `meta` (metadata) and `contents` (SGF text).
 *   Listing reads `meta` only; the SGF is read from `contents` when it is needed.
 * - Add unique compound index `parentId_name` on `meta` (`['parentId', 'name']`)
 *   to enforce one name per parent folder (including root).
 * - Per-model analysis lives in `analyses` (not embedded in SGF text in the library).
 */
export const DB_VERSION = 2;
export const META_STORE_NAME = 'meta';
export const CONTENTS_STORE_NAME = 'contents';
export const ANALYSES_STORE_NAME = 'analyses';

/** Compound unique index: one name per parent folder (including root). */
export const PARENT_NAME_INDEX = 'parentId_name';

/** v1 store name; removed when the v2 upgrade copies rows into `meta`. */
const LEGACY_ITEMS_STORE_NAME = 'items';

// Migration key to track if .sgf extension migration has run
const MIGRATION_KEY = 'kaya-library-sgf-extension-migrated';

/**
 * Get the `meta` object store for a transaction that only touches metadata.
 */
export function getMetaStore(
  db: IDBDatabase,
  mode: IDBTransactionMode = 'readonly'
): IDBObjectStore {
  const transaction = db.transaction(META_STORE_NAME, mode);
  return transaction.objectStore(META_STORE_NAME);
}

/**
 * Get the `contents` object store for a transaction that only touches SGF text.
 */
export function getContentsStore(
  db: IDBDatabase,
  mode: IDBTransactionMode = 'readonly'
): IDBObjectStore {
  const transaction = db.transaction(CONTENTS_STORE_NAME, mode);
  return transaction.objectStore(CONTENTS_STORE_NAME);
}

/**
 * Open meta + contents + analyses. Use for delete/clear (and any write that
 * must keep the three stores aligned).
 */
export function getLibraryStores(
  db: IDBDatabase,
  mode: IDBTransactionMode = 'readonly'
): {
  meta: IDBObjectStore;
  contents: IDBObjectStore;
  analyses: IDBObjectStore;
  transaction: IDBTransaction;
} {
  const transaction = db.transaction(
    [META_STORE_NAME, CONTENTS_STORE_NAME, ANALYSES_STORE_NAME],
    mode
  );
  return {
    meta: transaction.objectStore(META_STORE_NAME),
    contents: transaction.objectStore(CONTENTS_STORE_NAME),
    analyses: transaction.objectStore(ANALYSES_STORE_NAME),
    transaction,
  };
}

export function getAnalysesStore(
  db: IDBDatabase,
  mode: IDBTransactionMode = 'readonly'
): IDBObjectStore {
  return db.transaction(ANALYSES_STORE_NAME, mode).objectStore(ANALYSES_STORE_NAME);
}

/**
 * Settles when a readwrite transaction is durable: resolves on `complete`,
 * rejects on `abort` or `error`.
 *
 * A request's `success` is not a commit. A quota error, for one, aborts the
 * transaction after its put succeeded, so resolving on the request reported a
 * save that never reached disk. Call it before the first await on the
 * transaction, so `complete` cannot fire unobserved.
 */
export function transactionDone(transaction: IDBTransaction): Promise<void> {
  const done = new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = () =>
      reject(transaction.error ?? new DOMException('Transaction aborted', 'AbortError'));
    transaction.onerror = () => reject(transaction.error);
  });
  // A failed request already rejects its own promise; this one is awaited
  // only on the success path, so keep it from being reported as unhandled.
  done.catch(() => {});
  return done;
}

/**
 * Wrap an IDBRequest in a Promise.
 */
export function idbRequest<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

/**
 * v1→v2 on `upgradeTx`, in this order:
 *
 * 1. Split the v1 store `items` into `meta` and `contents`. Add `analyses`
 *    for analysis results.
 *    - property `content` moves to the `contents` store.
 *    - Other properties move to the `meta` store.
 *    - `analyses`: per-model analysis results. Key `['fileId', 'modelId']`,
 *      index `fileId`.
 *
 * 2. Changes in store `meta`:
 *    - Change `parentId` from `null` / `undefined` to `ROOT_FOLDER_ID` so it
 *      is indexable.
 *    - Add the unique index `parentId_name` on `['parentId', 'name']` to
 *      enforce one name per parent folder (including root). Deduplicate items
 *      with the same name in the same parent folder before adding the index,
 *      to avoid ConstraintError.
 *
 * Do not await non-IDB work here, or `upgradeTx` can commit before `getAll`
 * finishes.
 */
function migrateV1ToV2(upgradeTx: IDBTransaction): void {
  const db = upgradeTx.db;

  if (!db.objectStoreNames.contains(META_STORE_NAME)) {
    const store = db.createObjectStore(META_STORE_NAME, { keyPath: 'id' });
    store.createIndex('parentId', 'parentId', { unique: false });
    store.createIndex('type', 'type', { unique: false });
    store.createIndex('name', 'name', { unique: false });
    store.createIndex('updatedAt', 'updatedAt', { unique: false });
  }
  if (!db.objectStoreNames.contains(CONTENTS_STORE_NAME)) {
    db.createObjectStore(CONTENTS_STORE_NAME, { keyPath: 'id' });
  }
  if (!db.objectStoreNames.contains(ANALYSES_STORE_NAME)) {
    const analyses = db.createObjectStore(ANALYSES_STORE_NAME, {
      keyPath: ['fileId', 'modelId'],
    });
    analyses.createIndex('fileId', 'fileId', { unique: false });
  }

  const meta = upgradeTx.objectStore(META_STORE_NAME);

  const ensureParentNameIndex = () => {
    if (meta.indexNames.contains(PARENT_NAME_INDEX)) {
      return;
    }
    meta.createIndex(PARENT_NAME_INDEX, ['parentId', 'name'], { unique: true });
  };

  if (!db.objectStoreNames.contains(LEGACY_ITEMS_STORE_NAME)) {
    ensureParentNameIndex();
    return;
  }

  const items = upgradeTx.objectStore(LEGACY_ITEMS_STORE_NAME);
  const contents = upgradeTx.objectStore(CONTENTS_STORE_NAME);
  const allReq = items.getAll();
  allReq.onsuccess = () => {
    const rows = allReq.result as Array<
      LibraryItemMeta & {
        parentId: LibraryItemId | null;
        content?: string;
      }
    >;

    const byParent = new Map<LibraryItemId, typeof rows>();
    for (const raw of rows) {
      const parentId =
        raw.parentId === null || raw.parentId === undefined ? ROOT_FOLDER_ID : raw.parentId;
      const row = { ...raw, parentId };
      const list = byParent.get(parentId);
      if (list) {
        list.push(row);
      } else {
        byParent.set(parentId, [row]);
      }
    }

    for (const siblings of byParent.values()) {
      siblings.sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
      const kept: LibraryItemMeta[] = [];
      for (const item of siblings) {
        const { content, ...metaFields } = item;
        const metaRow: LibraryItemMeta = {
          ...metaFields,
          name: makeUniqueName(item.name, kept, item.id),
        };
        meta.put(metaRow);
        if (item.type === 'file' && typeof content === 'string') {
          const row: LibraryContent = { id: item.id, sgf: content };
          contents.put(row);
        }
        kept.push(metaRow);
      }
    }

    db.deleteObjectStore(LEGACY_ITEMS_STORE_NAME);
    ensureParentNameIndex();
  };
}

/** The stored library has a later schema than this build: a newer Kaya opened it. */
export class LibraryVersionError extends Error {
  constructor() {
    super('The library was updated by a newer version of Kaya.');
    this.name = 'LibraryVersionError';
  }
}

export interface OpenDatabaseOptions {
  /**
   * The schema upgrade waits for another tab that still has the library open
   * (v0.5.2 and earlier do not close it on `versionchange`). The open goes on
   * and resolves once that tab is gone, so this is a notice, not a failure.
   */
  onBlocked?: () => void;
}

/**
 * Open the IndexedDB database, creating object stores and indexes if needed.
 * Includes a timeout for environments where IndexedDB never answers. Once it
 * answers with an upgrade to run, or one to wait for, the timeout is off: a
 * large library may take longer, and giving up would not stop the upgrade.
 */
export function openDatabase({ onBlocked }: OpenDatabaseOptions = {}): Promise<IDBDatabase> {
  const INIT_TIMEOUT_MS = 10000; // 10 seconds timeout

  return new Promise<IDBDatabase>((resolve, reject) => {
    let timeoutId: ReturnType<typeof setTimeout> | null = null;
    let completed = false;

    const stopTimeout = () => {
      if (timeoutId) {
        clearTimeout(timeoutId);
        timeoutId = null;
      }
    };

    const complete = (success: boolean, result?: IDBDatabase, error?: Error) => {
      if (completed) {
        // Nobody is waiting for this connection any more, and left open it
        // would block the next upgrade.
        result?.close();
        return;
      }
      completed = true;
      stopTimeout();
      if (success && result) {
        resolve(result);
      } else {
        reject(error || new Error('Database initialization failed'));
      }
    };

    // Set up timeout
    timeoutId = setTimeout(() => {
      complete(
        false,
        undefined,
        new Error(
          'Database initialization timed out. This may happen in private/incognito browsing mode with strict privacy settings.'
        )
      );
    }, INIT_TIMEOUT_MS);

    try {
      const request = indexedDB.open(DB_NAME, DB_VERSION);

      request.onerror = () => {
        complete(
          false,
          undefined,
          request.error?.name === 'VersionError'
            ? new LibraryVersionError()
            : new Error(
                'Failed to open library database. This may happen in private/incognito browsing mode.'
              )
        );
      };

      request.onsuccess = () => {
        complete(true, request.result);
      };

      request.onupgradeneeded = event => {
        stopTimeout();
        const oldVersion = event.oldVersion;
        const upgradeTx = (event.target as IDBOpenDBRequest).transaction;

        if (upgradeTx && oldVersion < 2) {
          migrateV1ToV2(upgradeTx);
        }
      };

      request.onblocked = () => {
        stopTimeout();
        onBlocked?.();
      };
    } catch (err) {
      complete(
        false,
        undefined,
        err instanceof Error ? err : new Error('Failed to initialize database')
      );
    }
  });
}

/**
 * Migration: Add .sgf extension to existing files that don't have it.
 * This runs once after initialization, tracked via localStorage.
 */
export async function migrateSgfExtensions(db: IDBDatabase): Promise<void> {
  // Check if migration has already run
  if (typeof localStorage !== 'undefined' && localStorage.getItem(MIGRATION_KEY)) {
    return;
  }

  const metaStore = getMetaStore(db, 'readwrite');
  const items = await idbRequest<LibraryItemMeta[]>(metaStore.getAll());

  let migrated = 0;
  for (const item of items) {
    if (item.type === 'file') {
      const ext = getExtension(item.name).toLowerCase();
      if (ext !== '.sgf') {
        // Add .sgf extension
        item.name = `${item.name}.sgf`;
        const writeStore = getMetaStore(db, 'readwrite');
        await idbRequest(writeStore.put(item));
        migrated++;
      }
    }
  }

  if (migrated > 0) {
    console.log(`Migrated ${migrated} library files to include .sgf extension`);
  }

  // Mark migration as complete
  if (typeof localStorage !== 'undefined') {
    localStorage.setItem(MIGRATION_KEY, 'true');
  }
}

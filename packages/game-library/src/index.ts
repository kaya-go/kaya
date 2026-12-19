/**
 * Library Storage Module
 *
 * Provides a unified interface for storing and managing SGF game files.
 */

export * from './types';
export * from './utils';
export { IndexedDBStorage } from './indexeddb-storage';
export { LibraryVersionError } from './indexeddb-db-init';
export type { ZipImportOptions, ZipExportOptions } from './indexeddb-zip-operations';

import { IndexedDBStorage } from './indexeddb-storage';
import type { LibraryStorage } from './types';

// Singleton storage instance
let storageInstance: LibraryStorage | null = null;

/**
 * Get the library storage instance.
 * Creates a new instance if one doesn't exist.
 */
export function getLibraryStorage(): LibraryStorage {
  if (!storageInstance) {
    storageInstance = new IndexedDBStorage();
  }
  return storageInstance;
}

/**
 * Close and drop the singleton. Dev HMR and full reloads must not leave the
 * previous `IDBDatabase` open — orphaned `contents` readonly txs block every
 * later `readwrite` on meta/contents/analyses (see chrome://indexeddb-internals).
 */
export function resetLibraryStorage(): void {
  if (storageInstance && storageInstance instanceof IndexedDBStorage) {
    storageInstance.close();
  }
  storageInstance = null;
}

if (typeof import.meta !== 'undefined' && import.meta.hot) {
  import.meta.hot.dispose(() => {
    resetLibraryStorage();
  });
}

if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', () => {
    resetLibraryStorage();
  });
}

/**
 * Initialize the library storage.
 * Should be called before using the storage.
 */
export async function initializeLibraryStorage(options?: {
  onBlocked?: () => void;
}): Promise<void> {
  const storage = getLibraryStorage();
  await storage.initialize(options);
}

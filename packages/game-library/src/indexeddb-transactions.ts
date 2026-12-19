/**
 * IndexedDB Transactions
 *
 * The writes that must be atomic, each inside one readwrite transaction over
 * the stores it touches. `IndexedDBStorage` validates and orders them.
 */

import type {
  AnalysisInput,
  AnalysisModelId,
  AnalysisRecord,
  LibraryContent,
  LibraryFile,
  LibraryItemId,
  LibraryItemMeta,
} from './types';
import { makeUniqueName } from './utils';
import {
  getAnalysesStore,
  getLibraryStores,
  getMetaStore,
  idbRequest,
  transactionDone,
} from './indexeddb-db-init';

/**
 * Pick a free name and store the new meta row inside ONE transaction.
 *
 * Choosing the name in one transaction and adding the record in another let
 * two concurrent creates settle on the same name: IndexedDB serializes
 * readwrite transactions on a store, so doing both in one means the second
 * create sees the first. Duplicate names are not cosmetic - ZIP export
 * writes one entry per name, so the duplicates were dropped on the way out.
 *
 * When `content.sgf` is set, the matching `contents` row is written on the same
 * transaction so a crash cannot leave a file meta without text (or the reverse).
 * When `content.analyses` is non-empty, those model rows are written on
 * the same transaction too (storage stamps `fileId`). Omit `content` for a folder.
 */
export async function addWithUniqueName<T extends LibraryItemMeta>(
  db: IDBDatabase,
  parentId: LibraryItemId,
  desiredName: string,
  build: (uniqueName: string) => T,
  content?: {
    sgf?: string;
    analyses?: readonly AnalysisInput[];
  }
): Promise<T> {
  const { sgf, analyses: analysisRows } = content ?? {};
  const { meta, contents, analyses, transaction } = getLibraryStores(db, 'readwrite');
  const committed = transactionDone(transaction);

  // ROOT_FOLDER_ID (`''`) is indexed; no special-case scan for root.
  const siblings = await idbRequest<LibraryItemMeta[]>(meta.index('parentId').getAll(parentId));

  const item = build(makeUniqueName(desiredName, siblings));
  await idbRequest(meta.add(item));
  if (sgf !== undefined) {
    const row: LibraryContent = { id: item.id, sgf };
    await idbRequest(contents.add(row));
  }
  for (const write of analysisRows ?? []) {
    const record: AnalysisRecord = { ...write, fileId: item.id };
    await idbRequest(analyses.put(record));
  }
  await committed;
  return item;
}

/**
 * Read a meta row, transform it and write it back inside ONE transaction.
 *
 * Reading through one transaction and writing through another leaves a
 * window for a concurrent writer: the second write is built on a record
 * read before the first landed, so it silently reverts it. An autosave
 * racing a rename did exactly that, restoring the pre-save game content.
 */
export async function mutateMeta<T extends LibraryItemMeta>(
  db: IDBDatabase,
  id: LibraryItemId,
  transform: (current: LibraryItemMeta) => T
): Promise<T> {
  const meta = getMetaStore(db, 'readwrite');
  const committed = transactionDone(meta.transaction);
  const current = await idbRequest<LibraryItemMeta | null>(meta.get(id));
  if (!current) {
    throw new Error('Item not found');
  }
  const updated = transform(current);
  // Same `meta`, so the put rides the transaction the get was issued on.
  await idbRequest(meta.put(updated));
  await committed;
  return updated;
}

/**
 * Replace a file's text, the meta derived from it and the given analyses rows.
 *
 * One transaction for the three: an autosave racing a rename must not revert
 * either side, a crash must not leave size/metadata pointing at a different
 * sgf than `contents`, and analysis for this save must not land without the
 * matching game text (or the reverse).
 */
export async function replaceFile(
  db: IDBDatabase,
  id: LibraryItemId,
  derived: Pick<LibraryFile, 'metadata' | 'size' | 'updatedAt'>,
  sgf: string,
  analysisRows: readonly AnalysisInput[]
): Promise<LibraryFile> {
  const { meta, contents, analyses, transaction } = getLibraryStores(db, 'readwrite');
  const committed = transactionDone(transaction);
  const current = await idbRequest<LibraryItemMeta | undefined>(meta.get(id));
  if (!current || current.type !== 'file') {
    throw new Error('File not found');
  }

  const updated: LibraryFile = { ...current, ...derived };
  await idbRequest(meta.put(updated));
  const row: LibraryContent = { id, sgf };
  await idbRequest(contents.put(row));
  for (const write of analysisRows) {
    const record: AnalysisRecord = { ...write, fileId: id };
    await idbRequest(analyses.put(record));
  }
  await committed;
  return updated;
}

/** Remove an item's meta row and, for a file, its text and every analyses row. */
export async function removeItem(db: IDBDatabase, item: LibraryItemMeta): Promise<void> {
  const { meta, contents, analyses, transaction } = getLibraryStores(db, 'readwrite');
  const committed = transactionDone(transaction);
  await idbRequest(meta.delete(item.id));
  if (item.type === 'file') {
    await idbRequest(contents.delete(item.id));
    await deleteAnalysisRows(analyses, item.id);
  }
  await committed;
}

/** Upsert analyses rows in one transaction. */
export async function putAnalysisRows(
  db: IDBDatabase,
  records: readonly AnalysisRecord[]
): Promise<void> {
  const store = getAnalysesStore(db, 'readwrite');
  const committed = transactionDone(store.transaction);
  for (const row of records) {
    await idbRequest(store.put(row));
  }
  await committed;
}

/**
 * Delete a file's analyses rows on the caller's transaction: the named models,
 * or every model when `modelIds` is omitted.
 */
export async function deleteAnalysisRows(
  analyses: IDBObjectStore,
  fileId: LibraryItemId,
  modelIds?: readonly AnalysisModelId[]
): Promise<void> {
  // Keys only: the rows hold every analysed position of the game.
  const keys = modelIds
    ? modelIds.map(modelId => [fileId, modelId])
    : await idbRequest(analyses.index('fileId').getAllKeys(fileId));
  for (const key of keys) {
    await idbRequest(analyses.delete(key));
  }
}

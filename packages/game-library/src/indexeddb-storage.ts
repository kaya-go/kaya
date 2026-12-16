/**
 * IndexedDB Storage Implementation
 *
 * Web-based storage using IndexedDB for the game library.
 * Works in both web and desktop (Tauri) environments.
 */

import type {
  LibraryStorage,
  LibraryItemMeta,
  LibraryFile,
  LibraryFolder,
  LibraryItemId,
  LibraryContent,
  AnalysisRecord,
  AnalysisModelId,
  AnalysisInput,
  CreateFileOptions,
  CreateFolderOptions,
  MoveItemOptions,
  RenameItemOptions,
  ImportResult,
  ExportResult,
  LibraryStats,
  UpdateFileOptions,
} from './types';
import {
  computeLibraryStats,
  generateId,
  now,
  extractSGFMetadata,
  validateSGF,
  sanitizeFilename,
  ensureSGFExtension,
  makeUniqueName,
  ROOT_FOLDER_ID,
} from './utils';
import {
  openDatabase,
  migrateSgfExtensions,
  getMetaStore,
  getContentsStore,
  getLibraryStores,
  getAnalysesStore,
  idbRequest,
  transactionDone,
} from './indexeddb-db-init';
import { importZipToStorage, exportStorageToZip } from './indexeddb-zip-operations';

export class IndexedDBStorage implements LibraryStorage {
  private db: IDBDatabase | null = null;
  private initPromise: Promise<void> | null = null;
  private initError: Error | null = null;

  async initialize(): Promise<void> {
    // If initialization failed previously, throw the cached error
    if (this.initError) {
      throw this.initError;
    }

    // Always wait for an in-flight init: `this.db` is assigned before
    // migrateSgfExtensions finishes, and that migration holds a readwrite on
    // `meta`. Returning early here let refresh/getItem race the migration and
    // queue forever if anything else nested another overlapping write.
    if (this.initPromise) {
      return this.initPromise;
    }

    // If already initialized, return immediately
    if (this.db) return;

    // Check if IndexedDB is available
    if (typeof indexedDB === 'undefined') {
      this.initError = new Error(
        'IndexedDB is not available. Library storage requires IndexedDB support.'
      );
      throw this.initError;
    }

    this.initPromise = (async () => {
      try {
        this.db = await openDatabase();

        // Handle database connection being closed unexpectedly
        this.db.onclose = () => {
          this.db = null;
          this.initPromise = null;
        };

        this.db.onerror = () => {
          console.error('IndexedDB error occurred');
        };

        // Run migrations
        try {
          await migrateSgfExtensions(this.db);
        } catch (migrationError) {
          console.warn('Migration warning:', migrationError);
          // Don't fail initialization for migration errors
        }
      } catch (err) {
        this.initError = err instanceof Error ? err : new Error('Database initialization failed');
        this.initPromise = null;
        throw this.initError;
      }
    })();

    return this.initPromise;
  }

  /**
   * Ensures the database is initialized before performing operations.
   * This allows operations to wait for initialization if it's in progress.
   */
  private async ensureInitialized(): Promise<void> {
    // Prefer waiting on initPromise even when `this.db` is already set — the
    // connection is usable for new transactions only after migrations finish.
    if (this.initError) {
      throw this.initError;
    }
    if (this.initPromise) {
      await this.initPromise;
      return;
    }
    if (this.db) return;

    await this.initialize();
  }

  private requireDb(): IDBDatabase {
    if (!this.db) {
      throw new Error('Database not initialized. Please wait for initialization to complete.');
    }
    return this.db;
  }

  /**
   * Close the IndexedDB connection. Needed on HMR dispose / page teardown —
   * otherwise each reload opens another connection while abandoned readonly
   * transactions on `contents` keep blocking every `readwrite` that touches it.
   */
  close(): void {
    if (this.db) {
      try {
        this.db.close();
      } catch {
        // ignore — connection may already be closing
      }
      this.db = null;
    }
    this.initPromise = null;
    this.initError = null;
  }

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
  private async addWithUniqueName<T extends LibraryItemMeta>(
    parentId: LibraryItemId,
    desiredName: string,
    build: (uniqueName: string) => T,
    content?: {
      sgf?: string;
      analyses?: readonly AnalysisInput[];
    }
  ): Promise<T> {
    const { sgf, analyses: analysisRows } = content ?? {};
    const { meta, contents, analyses, transaction } = getLibraryStores(
      this.requireDb(),
      'readwrite'
    );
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
  private async mutateMeta<T extends LibraryItemMeta>(
    id: LibraryItemId,
    transform: (current: LibraryItemMeta) => T
  ): Promise<T> {
    const meta = getMetaStore(this.requireDb(), 'readwrite');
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

  async getItems(parentId: LibraryItemId = ROOT_FOLDER_ID): Promise<LibraryItemMeta[]> {
    await this.ensureInitialized();
    const meta = getMetaStore(this.requireDb());
    const items = await idbRequest<LibraryItemMeta[]>(meta.index('parentId').getAll(parentId));

    // Sort: folders first, then by name
    return items.sort((a, b) => {
      if (a.type !== b.type) {
        return a.type === 'folder' ? -1 : 1;
      }
      return a.name.localeCompare(b.name);
    });
  }

  async getAllItems(): Promise<LibraryItemMeta[]> {
    await this.ensureInitialized();
    return idbRequest<LibraryItemMeta[]>(getMetaStore(this.requireDb()).getAll());
  }

  async getItem(id: LibraryItemId): Promise<LibraryItemMeta | null> {
    await this.ensureInitialized();
    // IndexedDB yields `undefined` for a missing key; the signature promises null.
    return (
      (await idbRequest<LibraryItemMeta | undefined>(getMetaStore(this.requireDb()).get(id))) ??
      null
    );
  }

  async getSgf(id: LibraryItemId): Promise<string | null> {
    await this.ensureInitialized();
    const row = await idbRequest<LibraryContent | undefined>(
      getContentsStore(this.requireDb()).get(id)
    );
    return row?.sgf ?? null;
  }

  async getAnalysis(
    fileId: LibraryItemId,
    modelId: AnalysisModelId
  ): Promise<AnalysisRecord | null> {
    await this.ensureInitialized();
    const row = await idbRequest<AnalysisRecord | undefined>(
      getAnalysesStore(this.requireDb()).get([fileId, modelId])
    );
    return row ?? null;
  }

  async getAnalyses(fileId: LibraryItemId, modelId?: AnalysisModelId): Promise<AnalysisRecord[]> {
    if (modelId !== undefined) {
      const row = await this.getAnalysis(fileId, modelId);
      return row ? [row] : [];
    }
    await this.ensureInitialized();
    return idbRequest<AnalysisRecord[]>(
      getAnalysesStore(this.requireDb()).index('fileId').getAll(fileId)
    );
  }

  async putAnalysis(record: AnalysisRecord): Promise<void> {
    await this.putAnalyses([record]);
  }

  async putAnalyses(records: readonly AnalysisRecord[]): Promise<void> {
    await this.ensureInitialized();
    if (records.length === 0) return;
    const store = getAnalysesStore(this.requireDb(), 'readwrite');
    const committed = transactionDone(store.transaction);
    for (const row of records) {
      await idbRequest(store.put(row));
    }
    await committed;
  }

  async deleteAnalysis(fileId: LibraryItemId, modelId: AnalysisModelId): Promise<void> {
    await this.deleteAnalyses(fileId, [modelId]);
  }

  async deleteAnalyses(
    fileId: LibraryItemId,
    modelIds?: readonly AnalysisModelId[]
  ): Promise<void> {
    await this.ensureInitialized();
    const store = getAnalysesStore(this.requireDb(), 'readwrite');
    const committed = transactionDone(store.transaction);
    if (modelIds !== undefined) {
      for (const modelId of modelIds) {
        await idbRequest(store.delete([fileId, modelId]));
      }
    } else {
      const existing = await idbRequest<AnalysisRecord[]>(store.index('fileId').getAll(fileId));
      for (const row of existing) {
        await idbRequest(store.delete([row.fileId, row.modelId]));
      }
    }
    await committed;
  }

  async createFile(options: CreateFileOptions): Promise<LibraryFile> {
    await this.ensureInitialized();
    const { name, content, parentId = ROOT_FOLDER_ID, validation, analyses } = options;

    validateSGF(content, validation);

    const metadata = extractSGFMetadata(content);
    const timestamp = now();

    const file = await this.addWithUniqueName<LibraryFile>(
      parentId,
      ensureSGFExtension(sanitizeFilename(name)),
      uniqueName => ({
        id: generateId(),
        name: uniqueName,
        type: 'file',
        parentId,
        createdAt: timestamp,
        updatedAt: timestamp,
        metadata,
        size: new Blob([content]).size,
      }),
      { sgf: content, analyses }
    );

    // Update parent folder's item count
    if (parentId) {
      await this.updateFolderCount(parentId);
    }

    return file;
  }

  async createFolder(options: CreateFolderOptions): Promise<LibraryFolder> {
    await this.ensureInitialized();
    const { name, parentId = ROOT_FOLDER_ID } = options;

    // Get existing items in the parent folder for uniqueness check
    const timestamp = now();

    const folder = await this.addWithUniqueName<LibraryFolder>(
      parentId,
      sanitizeFilename(name),
      uniqueName => ({
        id: generateId(),
        name: uniqueName,
        type: 'folder',
        parentId,
        createdAt: timestamp,
        updatedAt: timestamp,
        itemCount: 0,
      })
    );

    // Update parent folder's item count
    if (parentId) {
      await this.updateFolderCount(parentId);
    }

    return folder;
  }

  async updateFile(
    id: LibraryItemId,
    content: string,
    options: UpdateFileOptions = {}
  ): Promise<LibraryFile> {
    await this.ensureInitialized();
    validateSGF(content, options.validation);

    const metadata = extractSGFMetadata(content);
    const size = new Blob([content]).size;
    const timestamp = now();

    // One transaction for meta + text (+ analyses when provided): an autosave
    // racing a rename must not revert either side, a crash must not leave
    // size/metadata pointing at a different sgf than `contents`, and analysis
    // for this save must not land without the matching game text (or the reverse).
    const { meta, contents, analyses, transaction } = getLibraryStores(
      this.requireDb(),
      'readwrite'
    );
    const committed = transactionDone(transaction);
    const current = await idbRequest<LibraryItemMeta | undefined>(meta.get(id));
    if (!current || current.type !== 'file') {
      throw new Error('File not found');
    }

    const updated: LibraryFile = {
      ...current,
      metadata,
      size,
      updatedAt: timestamp,
    };
    await idbRequest(meta.put(updated));
    const row: LibraryContent = { id, sgf: content };
    await idbRequest(contents.put(row));
    // Prefer `analyses` (multi-model progressive KA split) over a single row.
    const analysisWrites =
      options.analyses !== undefined
        ? options.analyses
        : options.analysis !== undefined
          ? [options.analysis]
          : undefined;
    if (analysisWrites) {
      for (const write of analysisWrites) {
        const record: AnalysisRecord = { ...write, fileId: id };
        await idbRequest(analyses.put(record));
      }
    }
    await committed;
    return updated;
  }

  async renameItem(options: RenameItemOptions): Promise<LibraryItemMeta> {
    await this.ensureInitialized();
    const { itemId, newName } = options;

    const item = await this.getItem(itemId);
    if (!item) {
      throw new Error('Item not found');
    }

    // Get siblings for uniqueness check
    const siblings = await this.getItems(item.parentId);
    const sanitizedName = sanitizeFilename(newName);
    const uniqueName = makeUniqueName(sanitizedName, siblings, itemId);

    return this.mutateMeta(itemId, current => ({
      ...current,
      name: uniqueName,
      updatedAt: now(),
    }));
  }

  async moveItem(options: MoveItemOptions): Promise<LibraryItemMeta> {
    await this.ensureInitialized();
    const { itemId, newParentId } = options;

    const item = await this.getItem(itemId);
    if (!item) {
      throw new Error('Item not found');
    }

    // Prevent moving a folder into itself or its descendants
    if (item.type === 'folder' && newParentId) {
      const isDescendant = await this.isDescendant(newParentId, itemId);
      if (isDescendant) {
        throw new Error('Cannot move a folder into its own descendant');
      }
    }

    const oldParentId = item.parentId;

    // Get new siblings for uniqueness check
    const newSiblings = await this.getItems(newParentId);
    const uniqueName = makeUniqueName(item.name, newSiblings, itemId);

    const updatedItem = await this.mutateMeta(itemId, current => ({
      ...current,
      name: uniqueName,
      parentId: newParentId,
      updatedAt: now(),
    }));

    // Update folder counts
    if (oldParentId) {
      await this.updateFolderCount(oldParentId);
    }
    if (newParentId) {
      await this.updateFolderCount(newParentId);
    }

    return updatedItem;
  }

  async deleteItem(id: LibraryItemId): Promise<void> {
    await this.ensureInitialized();
    const item = await this.getItem(id);
    if (!item) {
      return;
    }

    const parentId = item.parentId;

    // If it's a folder, delete all children recursively
    if (item.type === 'folder') {
      const children = await this.getItems(id);
      for (const child of children) {
        await this.deleteItem(child.id);
      }
    }

    const { meta, contents, analyses, transaction } = getLibraryStores(
      this.requireDb(),
      'readwrite'
    );
    const committed = transactionDone(transaction);
    await idbRequest(meta.delete(id));
    if (item.type === 'file') {
      await idbRequest(contents.delete(id));
      const analysisRows = await idbRequest<AnalysisRecord[]>(analyses.index('fileId').getAll(id));
      for (const row of analysisRows) {
        await idbRequest(analyses.delete([row.fileId, row.modelId]));
      }
    }
    await committed;

    // Update parent folder's item count
    if (parentId) {
      await this.updateFolderCount(parentId);
    }
  }

  async importZip(
    data: ArrayBuffer,
    options?: {
      prepareSgf?: (sgf: string) => Promise<{
        content: string;
        analyses?: AnalysisInput[];
      }>;
    }
  ): Promise<ImportResult> {
    await this.ensureInitialized();
    return importZipToStorage(data, this, options);
  }

  async exportZip(options?: {
    readSgf?: (id: LibraryItemId) => Promise<string | null>;
  }): Promise<ExportResult> {
    await this.ensureInitialized();
    return exportStorageToZip(this, options);
  }

  async getStats(): Promise<LibraryStats> {
    await this.ensureInitialized();
    return computeLibraryStats(await this.getAllItems());
  }

  async clear(): Promise<void> {
    await this.ensureInitialized();
    const { meta, contents, analyses, transaction } = getLibraryStores(
      this.requireDb(),
      'readwrite'
    );
    const committed = transactionDone(transaction);
    await idbRequest(meta.clear());
    await idbRequest(contents.clear());
    await idbRequest(analyses.clear());
    await committed;
  }

  // Private helper methods

  private async updateFolderCount(folderId: LibraryItemId): Promise<void> {
    const folder = await this.getItem(folderId);
    if (!folder || folder.type !== 'folder') return;

    const children = await this.getItems(folderId);

    await this.mutateMeta<LibraryFolder>(folderId, current => ({
      ...(current as LibraryFolder),
      itemCount: children.length,
      updatedAt: now(),
    }));
  }

  private async isDescendant(
    potentialDescendantId: LibraryItemId,
    ancestorId: LibraryItemId
  ): Promise<boolean> {
    let currentId: LibraryItemId | undefined = potentialDescendantId;

    // ROOT_FOLDER_ID is falsy (`''`), so the walk stops at the library root.
    while (currentId) {
      if (currentId === ancestorId) {
        return true;
      }
      const item = await this.getItem(currentId);
      currentId = item?.parentId;
    }

    return false;
  }
}

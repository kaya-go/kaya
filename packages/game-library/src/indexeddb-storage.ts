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
  addWithUniqueName,
  deleteAnalysisRows,
  mutateMeta,
  putAnalysisRows,
  removeItem,
  replaceFile,
} from './indexeddb-transactions';
import {
  openDatabase,
  migrateSgfExtensions,
  getMetaStore,
  getContentsStore,
  getLibraryStores,
  getAnalysesStore,
  idbRequest,
  transactionDone,
  type OpenDatabaseOptions,
} from './indexeddb-db-init';
import { importZipToStorage, exportStorageToZip } from './indexeddb-zip-operations';

export class IndexedDBStorage implements LibraryStorage {
  private db: IDBDatabase | null = null;
  private initPromise: Promise<void> | null = null;
  private initError: Error | null = null;

  async initialize(options: OpenDatabaseOptions = {}): Promise<void> {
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
        this.db = await openDatabase(options);

        // Handle database connection being closed unexpectedly
        this.db.onclose = () => {
          this.db = null;
          this.initPromise = null;
        };

        // A newer Kaya in another tab is upgrading the schema, and waits for
        // every older connection to close. The next use of the library here
        // then reports `LibraryVersionError` instead of blocking that tab.
        this.db.onversionchange = () => this.close();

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
    await putAnalysisRows(this.requireDb(), records);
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
    await deleteAnalysisRows(store, fileId, modelIds);
    await committed;
  }

  async createFile(options: CreateFileOptions): Promise<LibraryFile> {
    await this.ensureInitialized();
    const { name, content, parentId = ROOT_FOLDER_ID, validation, analyses } = options;

    validateSGF(content, validation);

    const metadata = extractSGFMetadata(content);
    const timestamp = now();

    const file = await addWithUniqueName<LibraryFile>(
      this.requireDb(),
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

    const folder = await addWithUniqueName<LibraryFolder>(
      this.requireDb(),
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

    // Prefer `analyses` (multi-model progressive KA split) over a single row.
    const analyses = options.analyses ?? (options.analysis ? [options.analysis] : []);
    return replaceFile(
      this.requireDb(),
      id,
      { metadata, size, updatedAt: now() },
      content,
      analyses
    );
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

    return mutateMeta(this.requireDb(), itemId, current => ({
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

    const updatedItem = await mutateMeta(this.requireDb(), itemId, current => ({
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

    await removeItem(this.requireDb(), item);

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

    await mutateMeta<LibraryFolder>(this.requireDb(), folderId, current => ({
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

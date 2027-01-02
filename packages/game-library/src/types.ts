/**
 * Library Storage Types
 *
 * Type definitions for the game library manager.
 */

/** Unique identifier for library items */
export type LibraryItemId = string;

/**
 * Stable id for which network produced an analysis: the storage id
 * (predefined `{name}.{quant}.onnx`, user upload SHA-256 base64url).
 */
export type AnalysisModelId = string;

/**
 * Short-key JSON for SGF `KA` and the library `analyses` store. Same shape in
 * both places so a result round-trips without a second schema.
 */
export interface KayaAnalysisData {
  /** Win Rate (0.0 to 1.0) */
  w: number;
  /** Score Lead (points, + for Black) */
  s: number;
  /** Visits (total simulations) — optional for raw NN */
  v?: number;
  /** Move suggestions */
  m: Array<{
    /** Move coordinate (e.g., "Q16") */
    m: string;
    /** Policy prior 0.0 to 1.0 */
    p: number;
    w?: number;
    s?: number;
    v?: number;
  }>;
  /** Ownership map, compressed string */
  o?: string;
  /**
   * ANALYSIS_ENGINE_VERSION that computed the values. Absent: 1, every KA
   * saved before 0.5.0.
   */
  e?: number;
  /**
   * Model id that produced this result (`name.quantization.onnx`). Absent on
   * KA written before multi-model persistence.
   */
  mid?: string;
}

/** Type of library item */
export type LibraryItemType = 'file' | 'folder';

/** Metadata for an SGF file */
export interface SGFMetadata {
  /** Game name (from GN property) */
  gameName?: string;
  /** Black player name (from PB property) */
  blackPlayer?: string;
  /** White player name (from PW property) */
  whitePlayer?: string;
  /** Black player rank (from BR property) */
  blackRank?: string;
  /** White player rank (from WR property) */
  whiteRank?: string;
  /** Game result (from RE property) */
  result?: string;
  /** Date played (from DT property) */
  date?: string;
  /** Event name (from EV property) */
  event?: string;
  /** Board size (from SZ property) */
  boardSize?: number;
  /** Komi (from KM property) */
  komi?: number;
  /** Handicap (from HA property) */
  handicap?: number;
  /** Number of moves in the game */
  moveCount?: number;
}

/** Base interface for library items */
export interface LibraryItemBase {
  /** Unique identifier */
  id: LibraryItemId;
  /** Display name (filename without extension for files) */
  name: string;
  /** Item type */
  type: LibraryItemType;
  /**
   * Id of the parent folder. Items at the library root use `ROOT_FOLDER_ID`
   * (`''`), which IndexedDB can index (unlike `null`).
   */
  parentId: LibraryItemId;
  /** Creation timestamp */
  createdAt: number;
  /** Last modified timestamp */
  updatedAt: number;
}

/** A folder in the library */
export interface LibraryFolder extends LibraryItemBase {
  type: 'folder';
  /** Number of items in this folder (including subfolders) */
  itemCount: number;
}

/** A file (SGF game) in the library. SGF text lives in the `contents` store — use `getSgf`. */
export interface LibraryFile extends LibraryItemBase {
  type: 'file';
  /** Extracted metadata from SGF */
  metadata: SGFMetadata;
  /** File size in bytes */
  size: number;
}

/** One row in the `contents` object store (SGF text for a library file). */
export interface LibraryContent {
  /** Same id as the `LibraryFile` row in `meta` */
  id: LibraryItemId;
  /** SGF text */
  sgf: string;
}

/**
 * One row in the `analyses` store: every analysed position for one file + model.
 * IndexedDB keyPath: `['fileId', 'modelId']`.
 */
export interface AnalysisRecord {
  fileId: LibraryItemId;
  modelId: AnalysisModelId;
  engineVersion: number;
  updatedAt: number;
  /**
   * `positionHash` (SHA-256 of the in-memory position cache key, base64url,
   * no padding) → short-key payload (same shape as SGF `KA` JSON).
   * A save replaces this map for the model.
   */
  results: Record<string, KayaAnalysisData>;
}

/**
 * Analysis payload for create/update. Storage stamps `fileId` from the file
 * being written so the row stays aligned with meta/contents in one transaction.
 */
export type AnalysisInput = Omit<AnalysisRecord, 'fileId'>;

/** A row in the `meta` store (file or folder metadata; SGF lives in `contents`). */
export type LibraryItemMeta = LibraryFolder | LibraryFile;

/**
 * How content entering the library is checked: `strict` for a new file (it
 * must read whole, `parseStrict`), `tolerant` for content that was already in
 * a library (a copy, a ZIP backup, a save that keeps the other games of a
 * collection), which v0.4.18 and earlier stored with parts `parseStrict`
 * refuses (`parseTolerant`). Neither lets in content that is not a game tree.
 */
export type SgfValidation = 'strict' | 'tolerant';

/** Options for creating a new file */
export interface CreateFileOptions {
  name: string;
  content: string;
  /** Parent folder. Omit, or pass `ROOT_FOLDER_ID`, for the library root. */
  parentId?: LibraryItemId;
  /** `strict` unless the content was already in a library. */
  validation?: SgfValidation;
  /**
   * When non-empty, each model's row is written in the same transaction as
   * meta + contents (storage stamps `fileId`).
   */
  analyses?: AnalysisInput[];
}

/** Options for updating a file's content */
export interface UpdateFileOptions {
  /** `strict` unless the content keeps parts already stored. */
  validation?: SgfValidation;
  /**
   * When set, replaces that model's analyses row in the same transaction as
   * meta + contents (storage stamps `fileId`). Ignored when `analyses` is set.
   */
  analysis?: AnalysisInput;
  /**
   * When set, replaces each listed model's row in the same transaction
   * (storage stamps `fileId`). Used when progressive KA→analyses migration
   * writes every `mid` bucket from a still-embedded SGF.
   */
  analyses?: readonly AnalysisInput[];
}

/** Options for creating a new folder */
export interface CreateFolderOptions {
  name: string;
  /** Parent folder. Omit, or pass `ROOT_FOLDER_ID`, for the library root. */
  parentId?: LibraryItemId;
}

/** Options for moving an item */
export interface MoveItemOptions {
  itemId: LibraryItemId;
  /** Destination folder. Pass `ROOT_FOLDER_ID` to move to the library root. */
  newParentId: LibraryItemId;
}

/** Options for renaming an item */
export interface RenameItemOptions {
  itemId: LibraryItemId;
  newName: string;
}

/**
 * Structured ZIP/library import failure. UI branches on `kind` instead of
 * parsing English message strings.
 */
export type ImportError =
  | { kind: 'sgf'; path: string; cause: unknown }
  | { kind: 'folder'; path: string; cause: unknown }
  | { kind: 'zip'; cause: unknown };

/** Result of an import operation */
export interface ImportResult {
  success: boolean;
  imported: number;
  failed: number;
  errors: ImportError[];
  /**
   * Paths of entries imported (and counted in `imported`) with parts that
   * cannot be read: stored as written, they open without those parts.
   */
  withDefects: string[];
}

/** Result of an export operation */
export interface ExportResult {
  success: boolean;
  data?: Blob;
  error?: string;
}

/** Storage statistics */
export interface LibraryStats {
  totalFiles: number;
  totalFolders: number;
  totalSize: number;
}

/** Abstract interface for library storage */
export interface LibraryStorage {
  /**
   * Initialize the storage (create database, etc.). `onBlocked` is called when
   * a schema upgrade has to wait for another tab to let the library go.
   */
  initialize(options?: { onBlocked?: () => void }): Promise<void>;

  /** Get all items in a folder. Omit `parentId`, or pass `ROOT_FOLDER_ID`, for the root. */
  getItems(parentId?: LibraryItemId): Promise<LibraryItemMeta[]>;

  /** Get all items recursively */
  getAllItems(): Promise<LibraryItemMeta[]>;

  /** Get a single item by ID */
  getItem(id: LibraryItemId): Promise<LibraryItemMeta | null>;

  /** SGF text for a file, or null when missing (`contents` only — no KA embed) */
  getSgf(id: LibraryItemId): Promise<string | null>;

  /** One file+model analyses row, or null when missing. */
  getAnalysis(fileId: LibraryItemId, modelId: AnalysisModelId): Promise<AnalysisRecord | null>;

  /**
   * Analysis rows for a file (one row per model). Pass `modelId` for that
   * model only; omit for every model stored for that file.
   */
  getAnalyses(fileId: LibraryItemId, modelId?: AnalysisModelId): Promise<AnalysisRecord[]>;

  /** Upsert one file+model analyses row (replaces its `results` map). */
  putAnalysis(record: AnalysisRecord): Promise<void>;

  /** Upsert many file+model analyses rows in one transaction. Empty is a no-op. */
  putAnalyses(records: readonly AnalysisRecord[]): Promise<void>;

  /** Drop one file+model analyses row. */
  deleteAnalysis(fileId: LibraryItemId, modelId: AnalysisModelId): Promise<void>;

  /**
   * Drop analyses for a file. Omit `modelIds` (or pass nothing) to clear every
   * model; pass model ids to delete only those rows.
   */
  deleteAnalyses(fileId: LibraryItemId, modelIds?: readonly AnalysisModelId[]): Promise<void>;

  /** Create a new file */
  createFile(options: CreateFileOptions): Promise<LibraryFile>;

  /** Create a new folder */
  createFolder(options: CreateFolderOptions): Promise<LibraryFolder>;

  /** Update a file's content */
  updateFile(id: LibraryItemId, content: string, options?: UpdateFileOptions): Promise<LibraryFile>;

  /** Rename an item */
  renameItem(options: RenameItemOptions): Promise<LibraryItemMeta>;

  /** Move an item to a new parent */
  moveItem(options: MoveItemOptions): Promise<LibraryItemMeta>;

  /** Delete an item (and all children if folder) */
  deleteItem(id: LibraryItemId): Promise<void>;

  /**
   * Import files from a ZIP archive. Pass `prepareSgf` from the UI to strip
   * `KA` into analyses; storage itself does not parse analysis.
   */
  importZip(
    data: ArrayBuffer,
    options?: {
      prepareSgf?: (sgf: string) => Promise<{
        content: string;
        analyses?: AnalysisInput[];
      }>;
    }
  ): Promise<ImportResult>;

  /**
   * Export the library as a ZIP. Pass `readSgf` from the UI to embed analyses;
   * default reads plain `contents`.
   */
  exportZip(options?: {
    readSgf?: (id: LibraryItemId) => Promise<string | null>;
  }): Promise<ExportResult>;

  /** Get storage statistics */
  getStats(): Promise<LibraryStats>;

  /** Clear all data */
  clear(): Promise<void>;
}

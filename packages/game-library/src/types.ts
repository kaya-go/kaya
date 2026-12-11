/**
 * Library Storage Types
 *
 * Type definitions for the game library manager.
 */

/** Unique identifier for library items */
export type LibraryItemId = string;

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
}

/** Options for updating a file's content */
export interface UpdateFileOptions {
  /** `strict` unless the content keeps parts already stored. */
  validation?: SgfValidation;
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
  /** Initialize the storage (create database, etc.) */
  initialize(): Promise<void>;

  /** Get all items in a folder. Omit `parentId`, or pass `ROOT_FOLDER_ID`, for the root. */
  getItems(parentId?: LibraryItemId): Promise<LibraryItemMeta[]>;

  /** Get all items recursively */
  getAllItems(): Promise<LibraryItemMeta[]>;

  /** Get a single item by ID */
  getItem(id: LibraryItemId): Promise<LibraryItemMeta | null>;

  /** SGF text for a file, or null when missing */
  getSgf(id: LibraryItemId): Promise<string | null>;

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

  /** Import files from a ZIP archive */
  importZip(data: ArrayBuffer): Promise<ImportResult>;

  /** Export the entire library as a ZIP archive */
  exportZip(): Promise<ExportResult>;

  /** Get storage statistics */
  getStats(): Promise<LibraryStats>;

  /** Clear all data */
  clear(): Promise<void>;
}

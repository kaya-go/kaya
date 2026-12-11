/**
 * IndexedDB ZIP Import/Export Operations
 *
 * Handles importing SGF files from ZIP archives and exporting
 * the library as a ZIP archive.
 */

import type JSZipType from 'jszip';
import { decodeSgf } from '@kaya/sgf';
import type {
  LibraryItemMeta,
  LibraryFile,
  LibraryFolder,
  LibraryItemId,
  CreateFileOptions,
  CreateFolderOptions,
  ImportResult,
  ExportResult,
} from './types';
import { normalizeImportedSGFName, ROOT_FOLDER_ID, validateSGF } from './utils';

/**
 * Interface for storage operations needed by ZIP import/export.
 */
export interface ZipStorageOperations {
  getAllItems(): Promise<LibraryItemMeta[]>;
  getSgf(id: LibraryItemId): Promise<string | null>;
  createFile(options: CreateFileOptions): Promise<LibraryFile>;
  createFolder(options: CreateFolderOptions): Promise<LibraryFolder>;
}

/**
 * Import SGF files from a ZIP archive into storage.
 */
export async function importZipToStorage(
  data: ArrayBuffer,
  storage: ZipStorageOperations
): Promise<ImportResult> {
  const result: ImportResult = {
    success: false,
    imported: 0,
    failed: 0,
    errors: [],
    withDefects: [],
  };

  try {
    // Dynamic import of JSZip
    const JSZip = (await import('jszip')).default;
    const zip = await JSZip.loadAsync(data);

    // Create a map of folder paths to folder IDs
    const folderMap = new Map<string, LibraryItemId>();

    // First pass: create folders
    const folderPaths = new Set<string>();
    zip.forEach((relativePath: string, _file: JSZipType.JSZipObject) => {
      const parts = relativePath.split('/');
      let currentPath = '';
      for (let i = 0; i < parts.length - 1; i++) {
        currentPath += (currentPath ? '/' : '') + parts[i];
        folderPaths.add(currentPath);
      }
    });

    // Sort folder paths by depth (create parent folders first)
    const sortedFolderPaths = Array.from(folderPaths).sort(
      (a, b) => a.split('/').length - b.split('/').length
    );

    for (const folderPath of sortedFolderPaths) {
      const parts = folderPath.split('/');
      const folderName = parts[parts.length - 1];
      const parentPath = parts.slice(0, -1).join('/');
      const parentId = parentPath ? (folderMap.get(parentPath) ?? ROOT_FOLDER_ID) : ROOT_FOLDER_ID;

      try {
        const folder = await storage.createFolder({ name: folderName, parentId });
        folderMap.set(folderPath, folder.id);
      } catch (error) {
        result.errors.push({ kind: 'folder', path: folderPath, cause: error });
      }
    }

    // Second pass: create files
    const files: Array<{ path: string; file: JSZipType.JSZipObject }> = [];
    // Also match "game.sgf (1)": archives exported by older versions numbered
    // duplicates after the extension, and matching on ".sgf" alone skipped
    // those entries without reporting anything.
    const SGF_ENTRY = /\.sgf(\s*\(\d+\))?$/i;
    zip.forEach((relativePath: string, file: JSZipType.JSZipObject) => {
      if (!file.dir && SGF_ENTRY.test(relativePath)) {
        files.push({ path: relativePath, file });
      }
    });

    for (const { path, file } of files) {
      try {
        // Bytes, not 'string': JSZip would read every entry as UTF-8.
        const content = decodeSgf(await file.async('uint8array'));
        const parts = path.split('/');
        const fileName = parts[parts.length - 1];
        const parentPath = parts.slice(0, -1).join('/');
        const parentId = parentPath
          ? (folderMap.get(parentPath) ?? ROOT_FOLDER_ID)
          : ROOT_FOLDER_ID;

        // A ZIP is how a library is backed up and moved: its entries are
        // library content, which v0.4.18 and earlier stored with parts
        // `parseStrict` refuses. Refusing them would drop the user's own games
        // on a restore, so they are checked as stored content: kept as written,
        // and they open without what cannot be read. Content that is not a
        // game at all is still refused.
        const defects = validateSGF(content, 'tolerant');
        await storage.createFile({
          name: normalizeImportedSGFName(fileName),
          content,
          parentId,
          validation: 'tolerant',
        });
        result.imported++;
        if (defects.length > 0) result.withDefects.push(path);
      } catch (error) {
        result.failed++;
        // .sgf zip entry failed (validation or storage). UI branches on cause
        // via isSgfValidationError rather than on message text.
        result.errors.push({ kind: 'sgf', path, cause: error });
      }
    }

    result.success = result.imported > 0;
  } catch (error) {
    result.errors.push({ kind: 'zip', cause: error });
  }

  return result;
}

/**
 * Export all library items as a ZIP archive.
 */
export async function exportStorageToZip(storage: ZipStorageOperations): Promise<ExportResult> {
  try {
    // Dynamic import of JSZip
    const JSZip = (await import('jszip')).default;
    const zip = new JSZip();

    const allItems = await storage.getAllItems();

    // Build path map for folders
    const pathMap = new Map<LibraryItemId, string>();
    const buildPath = (item: LibraryItemMeta): string => {
      if (pathMap.has(item.id)) {
        return pathMap.get(item.id)!;
      }

      let path = item.name;
      if (item.parentId) {
        const parent = allItems.find(i => i.id === item.parentId);
        if (parent) {
          path = buildPath(parent) + '/' + path;
        }
      }
      pathMap.set(item.id, path);
      return path;
    };

    // Add all items to zip
    for (const item of allItems) {
      const path = buildPath(item);
      if (item.type === 'file') {
        const sgf = await storage.getSgf(item.id);
        if (sgf == null) {
          throw new Error(`Missing SGF content for library file ${item.id}`);
        }
        // File names already include .sgf extension
        zip.file(path, sgf);
      } else {
        // Folders need their own entry, otherwise an empty one has nothing to
        // carry it into the archive and does not come back on import.
        zip.folder(path);
      }
    }

    const blob = await zip.generateAsync({ type: 'blob' });
    return { success: true, data: blob };
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Unknown error',
    };
  }
}

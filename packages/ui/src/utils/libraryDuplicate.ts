/**
 * Copy library items into a folder: what Copy then Paste does.
 */

import {
  makeUniqueName,
  type LibraryFile,
  type LibraryFolder,
  type LibraryItemMeta,
  type LibraryItemId,
  type LibraryStorage,
} from '@kaya/game-library';
import type { DuplicateResult } from '../contexts/library-types';
import { copyAnalysesForFile } from './libraryAnalyses';

export type DuplicateStorage = Pick<
  LibraryStorage,
  'getItem' | 'getItems' | 'getSgf' | 'getAnalyses' | 'putAnalyses' | 'createFile' | 'createFolder'
>;

/** "game.sgf" -> "game (copy).sgf", "Joseki" -> "Joseki (copy)". */
export const copyName = (name: string): string =>
  name.toLowerCase().endsWith('.sgf') ? `${name.slice(0, -4)} (copy).sgf` : `${name} (copy)`;

/**
 * A copy of what is stored: checked as stored content, so a game v0.4.18
 * stored with parts that cannot be read is copied as it is. A failing item is
 * counted and the rest still copied, so a folder is never left half-made. It
 * never throws: every failure is in the result.
 *
 * With no destination, each copy sits beside its source. Pass `ROOT_FOLDER_ID`
 * (or another folder id) to paste into that folder. The copy is of the library
 * as it was before the paste: a folder pasted into itself or one of its
 * subfolders does not copy its own copy again.
 */
export async function duplicateLibraryItems(
  storage: DuplicateStorage,
  ids: readonly LibraryItemId[],
  destinationParentId?: LibraryItemId
): Promise<DuplicateResult> {
  const result: DuplicateResult = { copies: [], failures: [] };
  // Everything this paste wrote. Without it, a folder pasted into itself finds
  // its copy among its children and copies it, level after level, for good.
  const created = new Set<LibraryItemId>();

  const attempt = async <T>(name: string, copy: () => Promise<T>): Promise<T | null> => {
    try {
      return await copy();
    } catch (cause) {
      result.failures.push({ name, cause });
      return null;
    }
  };
  const copyFile = async (file: LibraryFile, name: string, parentId: LibraryItemId) => {
    const sgf = await storage.getSgf(file.id);
    if (sgf == null) {
      throw new Error(`Missing SGF content for library file ${file.id}`);
    }
    const copy = await storage.createFile({
      name,
      content: sgf,
      parentId,
      validation: 'tolerant',
    });
    await copyAnalysesForFile(storage, file.id, copy.id);
    created.add(copy.id);
    return copy;
  };
  const createFolder = async (name: string, parentId: LibraryItemId) => {
    const folder = await storage.createFolder({ name, parentId });
    created.add(folder.id);
    return folder;
  };
  const copyFolderContents = async (source: LibraryFolder, destId: LibraryItemId) => {
    const children = await attempt(source.name, () => storage.getItems(source.id));
    for (const child of children ?? []) {
      if (created.has(child.id)) continue;
      if (child.type === 'file') {
        await attempt(child.name, () => copyFile(child, child.name, destId));
        continue;
      }
      const folder = await attempt(child.name, () => createFolder(child.name, destId));
      if (folder) await copyFolderContents(child, folder.id);
    }
  };
  const duplicate = async (item: LibraryItemMeta): Promise<LibraryItemMeta> => {
    const parentId = destinationParentId === undefined ? item.parentId : destinationParentId;
    const siblings = await storage.getItems(parentId);
    // Beside the original, "(copy)" keeps the two apart. A paste into another
    // folder keeps the name and only uniquifies a collision.
    const base = parentId === item.parentId ? copyName(item.name) : item.name;
    const name = makeUniqueName(base, siblings);
    if (item.type === 'file') return copyFile(item, name, parentId);
    const folder = await createFolder(name, parentId);
    await copyFolderContents(item, folder.id);
    return folder;
  };

  for (const id of ids) {
    const item = await attempt(id, () => storage.getItem(id));
    const copy = item && (await attempt(item.name, () => duplicate(item)));
    if (copy) result.copies.push(copy);
  }
  return result;
}

/**
 * Library clipboard. Copy and cut remember rows; paste decides the folder.
 * A folder already carries its children, so a selected child of a selected
 * folder is not remembered again.
 */

import { ROOT_FOLDER_ID } from '@kaya/game-library';

/** Drop ids that sit inside another remembered id. */
export function topLevelIds(
  items: readonly { id: string; parentId: string }[],
  ids: readonly string[]
): string[] {
  const selected = new Set(ids);
  const parentOf = new Map(items.map(item => [item.id, item.parentId]));
  return ids.filter(id => {
    let parent = parentOf.get(id) ?? ROOT_FOLDER_ID;
    const seen = new Set<string>();
    // Empty string (ROOT_FOLDER_ID) is falsy, so the walk stops at the library root.
    while (parent) {
      if (selected.has(parent)) return false;
      if (seen.has(parent)) break;
      seen.add(parent);
      parent = parentOf.get(parent) ?? ROOT_FOLDER_ID;
    }
    return true;
  });
}

/**
 * Folder a paste lands in. Pasting onto a folder puts the rows inside it;
 * pasting onto a file puts them beside it. With no selection, paste at the
 * library root (`ROOT_FOLDER_ID`).
 */
export function pasteParentId(item: { id: string; type: string; parentId: string } | null): string {
  if (!item) return ROOT_FOLDER_ID;
  return item.type === 'folder' ? item.id : item.parentId;
}

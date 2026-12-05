import { describe, expect, test } from 'bun:test';
import type { LibraryItem, LibraryItemId } from '@kaya/game-library';
import { duplicateLibraryItems, type DuplicateStorage } from '../src/utils/libraryDuplicate';

/** Storage in memory. Refuses to grow past a bound, so a copy that never ends fails. */
function memoryStorage() {
  const items = new Map<LibraryItemId, LibraryItem>();
  let next = 0;
  const add = (item: Record<string, unknown>) => {
    if (items.size >= 100) throw new Error('copy never ends');
    const stored = { id: `i${++next}`, ...item } as unknown as LibraryItem;
    items.set(stored.id, stored);
    return stored;
  };
  const storage: DuplicateStorage = {
    getItem: async id => items.get(id) ?? null,
    getItems: async parentId =>
      [...items.values()].filter(item => item.parentId === (parentId ?? null)),
    createFile: async ({ name, content, parentId }) =>
      add({ type: 'file', name, content, parentId: parentId ?? null }) as never,
    createFolder: async ({ name, parentId }) =>
      add({ type: 'folder', name, parentId: parentId ?? null }) as never,
  };
  /** Folder and file names under a parent, as a nested list. */
  const tree = (parentId: LibraryItemId | null): unknown[] =>
    [...items.values()]
      .filter(item => item.parentId === parentId)
      .map(item => (item.type === 'folder' ? { [item.name]: tree(item.id) } : item.name));
  return { storage, add, tree };
}

function joseki() {
  const memory = memoryStorage();
  const folder = memory.add({ type: 'folder', name: 'Joseki', parentId: null });
  const sub = memory.add({ type: 'folder', name: '3-3', parentId: folder.id });
  memory.add({ type: 'file', name: 'a.sgf', content: '(;)', parentId: folder.id });
  return { ...memory, folder, sub };
}

describe('duplicateLibraryItems', () => {
  test('a folder pasted into itself copies it once', async () => {
    const { storage, folder, tree } = joseki();
    const result = await duplicateLibraryItems(storage, [folder.id], folder.id);

    expect(result.failures).toEqual([]);
    expect(tree(null)).toEqual([
      { Joseki: [{ '3-3': [] }, 'a.sgf', { Joseki: [{ '3-3': [] }, 'a.sgf'] }] },
    ]);
  });

  test('a folder pasted into one of its subfolders copies it once', async () => {
    const { storage, folder, sub, tree } = joseki();
    await duplicateLibraryItems(storage, [folder.id], sub.id);

    expect(tree(null)).toEqual([
      { Joseki: [{ '3-3': [{ Joseki: [{ '3-3': [] }, 'a.sgf'] }] }, 'a.sgf'] },
    ]);
  });

  test('a copy beside its source is named apart', async () => {
    const { storage, folder, tree } = joseki();
    await duplicateLibraryItems(storage, [folder.id]);

    expect(tree(null)).toEqual([
      { Joseki: [{ '3-3': [] }, 'a.sgf'] },
      { 'Joseki (copy)': [{ '3-3': [] }, 'a.sgf'] },
    ]);
  });
});

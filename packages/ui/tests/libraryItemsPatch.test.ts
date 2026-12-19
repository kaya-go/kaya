import { describe, test, expect } from 'bun:test';
import { ROOT_FOLDER_ID } from '@kaya/game-library';
import { idsMovableTo, renameInList, reparentItems } from '../src/utils/libraryItemsPatch';

const items = [
  { id: 'root-folder', name: 'games', parentId: ROOT_FOLDER_ID },
  { id: 'nested', name: 'opening', parentId: 'root-folder' },
  { id: 'file', name: 'a.sgf', parentId: 'nested' },
];

describe('reparentItems', () => {
  test('moves only the named rows and keeps the list when unchanged', () => {
    const moved = reparentItems(items, ['file'], ROOT_FOLDER_ID);
    expect(moved.find(item => item.id === 'file')?.parentId).toBe(ROOT_FOLDER_ID);
    expect(moved.find(item => item.id === 'nested')?.parentId).toBe('root-folder');
    expect(reparentItems(moved, ['file'], ROOT_FOLDER_ID)).toBe(moved);
  });
});

describe('renameInList', () => {
  test('replaces one name and keeps the list when unchanged', () => {
    const renamed = renameInList(items, 'file', 'b.sgf');
    expect(renamed.find(item => item.id === 'file')?.name).toBe('b.sgf');
    expect(renameInList(renamed, 'file', 'b.sgf')).toBe(renamed);
  });
});

describe('idsMovableTo', () => {
  test('rejects a folder moved onto itself or a descendant', () => {
    expect(idsMovableTo(items, ['file'], 'root-folder')).toEqual(['file']);
    expect(idsMovableTo(items, ['root-folder'], 'root-folder')).toEqual([]);
    expect(idsMovableTo(items, ['root-folder'], 'nested')).toEqual([]);
    expect(idsMovableTo(items, ['root-folder', 'file'], ROOT_FOLDER_ID)).toEqual([
      'root-folder',
      'file',
    ]);
  });
});

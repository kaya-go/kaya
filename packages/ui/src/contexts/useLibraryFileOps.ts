import { useCallback } from 'react';
import type { LibraryItemMeta, LibraryItemId, ImportResult } from '@kaya/game-library';
import { getLibraryStorage } from '@kaya/game-library';
import type { DuplicateResult } from './library-types';
import { duplicateLibraryItems } from '../utils/libraryDuplicate';
import { extractAnalysisInputsFromSgf, getLibraryExportSgf } from '../utils/librarySgfAnalyses';

interface UseLibraryFileOpsParams {
  refresh: () => Promise<void>;
  setError: (error: string | null) => void;
}

export function useLibraryFileOps({ refresh, setError }: UseLibraryFileOpsParams) {
  const importZip = useCallback(
    async (data: ArrayBuffer) => {
      const storage = getLibraryStorage();
      // Always extract KA into analyses — same as main importing SGF as-is
      // (saveAnalysisToSgf gates writes/hydrate, not import).
      const result = await storage.importZip(data, {
        prepareSgf: async sgf => {
          const { plain, analyses } = await extractAnalysisInputsFromSgf(sgf);
          return { content: plain, analyses };
        },
      });
      await refresh();
      return result;
    },
    [refresh]
  );

  const exportZip = useCallback(async () => {
    const storage = getLibraryStorage();
    // Always embed persisted analyses — same as main dumping stored content
    // (saveAnalysisToSgf gates writes, not download/export).
    const result = await storage.exportZip({
      readSgf: id => getLibraryExportSgf(storage, id),
    });
    if (result.success && result.data) {
      const url = URL.createObjectURL(result.data);
      const a = document.createElement('a');
      a.href = url;
      a.download = `kaya-library-${new Date().toISOString().slice(0, 10)}.zip`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } else if (result.error) {
      setError(result.error);
    }
  }, [setError]);

  const downloadFile = useCallback(async (id: LibraryItemId) => {
    const storage = getLibraryStorage();
    const item = await storage.getItem(id);
    if (!item || item.type !== 'file') return;

    const sgf = await getLibraryExportSgf(storage, id);
    if (sgf == null) return;

    const blob = new Blob([sgf], { type: 'application/x-go-sgf' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const filename = item.name.toLowerCase().endsWith('.sgf') ? item.name : `${item.name}.sgf`;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }, []);

  const downloadFolder = useCallback(
    async (id: LibraryItemId) => {
      const storage = getLibraryStorage();
      const folder = await storage.getItem(id);
      if (!folder || folder.type !== 'folder') return;

      try {
        const JSZip = (await import('jszip')).default;
        const zip = new JSZip();

        const allItems = await storage.getAllItems();

        const pathMap = new Map<LibraryItemId, string>();

        const isDescendantOf = (item: LibraryItemMeta, ancestorId: LibraryItemId): boolean => {
          if (item.parentId === ancestorId) return true;
          // Empty string (ROOT_FOLDER_ID) is falsy; stop at the library root.
          if (!item.parentId) return false;
          const parent = allItems.find(i => i.id === item.parentId);
          return parent ? isDescendantOf(parent, ancestorId) : false;
        };

        const buildRelativePath = (item: LibraryItemMeta): string => {
          if (pathMap.has(item.id)) {
            return pathMap.get(item.id)!;
          }

          let path = item.name;
          if (item.parentId && item.parentId !== id) {
            const parent = allItems.find(i => i.id === item.parentId);
            if (parent) {
              path = buildRelativePath(parent) + '/' + path;
            }
          }
          pathMap.set(item.id, path);
          return path;
        };

        for (const item of allItems) {
          if (item.type === 'file' && (item.parentId === id || isDescendantOf(item, id))) {
            const relativePath = buildRelativePath(item);
            const fullPath = folder.name + '/' + relativePath;
            const filename = item.name.toLowerCase().endsWith('.sgf')
              ? fullPath
              : `${fullPath}.sgf`;
            const sgf = await getLibraryExportSgf(storage, item.id);
            if (sgf == null) continue;
            zip.file(filename, sgf);
          }
        }

        const blob = await zip.generateAsync({ type: 'blob' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `${folder.name}.zip`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
      } catch (error) {
        setError(
          `Failed to download folder: ${error instanceof Error ? error.message : 'Unknown error'}`
        );
      }
    },
    [setError]
  );

  const downloadItems = useCallback(
    async (ids: LibraryItemId[]) => {
      if (ids.length === 0) return;

      if (ids.length === 1) {
        const storage = getLibraryStorage();
        const item = await storage.getItem(ids[0]);
        if (!item) return;
        if (item.type === 'file') {
          await downloadFile(ids[0]);
        } else {
          await downloadFolder(ids[0]);
        }
        return;
      }

      try {
        const storage = getLibraryStorage();
        const JSZip = (await import('jszip')).default;
        const zip = new JSZip();
        const allItems = await storage.getAllItems();
        const itemMap = new Map(allItems.map(i => [i.id, i]));

        const isDescendantOf = (itemId: LibraryItemId, ancestorId: LibraryItemId): boolean => {
          const item = itemMap.get(itemId);
          if (!item) return false;
          if (item.parentId === ancestorId) return true;
          // Empty string (ROOT_FOLDER_ID) is falsy; stop at the library root.
          if (!item.parentId) return false;
          return isDescendantOf(item.parentId, ancestorId);
        };

        const topLevelIds = ids.filter(id => {
          return !ids.some(otherId => otherId !== id && isDescendantOf(id, otherId));
        });

        const addFolderToZip = async (folderId: LibraryItemId, basePath: string) => {
          const children = allItems.filter(item => item.parentId === folderId);
          for (const child of children) {
            const path = basePath + '/' + child.name;
            if (child.type === 'file') {
              const filename = child.name.toLowerCase().endsWith('.sgf') ? path : `${path}.sgf`;
              const sgf = await getLibraryExportSgf(storage, child.id);
              if (sgf == null) continue;
              zip.file(filename, sgf);
            } else {
              await addFolderToZip(child.id, path);
            }
          }
        };

        for (const id of topLevelIds) {
          const item = itemMap.get(id);
          if (!item) continue;

          if (item.type === 'file') {
            const filename = item.name.toLowerCase().endsWith('.sgf')
              ? item.name
              : `${item.name}.sgf`;
            const sgf = await getLibraryExportSgf(storage, item.id);
            if (sgf == null) continue;
            zip.file(filename, sgf);
          } else {
            await addFolderToZip(item.id, item.name);
          }
        }

        const blob = await zip.generateAsync({ type: 'blob' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `kaya-selection-${new Date().toISOString().slice(0, 10)}.zip`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
      } catch (error) {
        setError(
          `Failed to download items: ${error instanceof Error ? error.message : 'Unknown error'}`
        );
      }
    },
    [downloadFile, downloadFolder, setError]
  );

  const duplicateItems = useCallback(
    async (ids: LibraryItemId[], destinationParentId?: LibraryItemId): Promise<DuplicateResult> => {
      const result = await duplicateLibraryItems(getLibraryStorage(), ids, destinationParentId);
      await refresh();
      return result;
    },
    [refresh]
  );

  return {
    importZip,
    exportZip,
    downloadFile,
    downloadFolder,
    downloadItems,
    duplicateItems,
  };
}

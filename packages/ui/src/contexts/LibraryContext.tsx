/**
 * Library Context
 *
 * Provides library state and operations to components.
 */

import React, { createContext, useContext, useCallback, useMemo } from 'react';
import { getLibraryStorage, ROOT_FOLDER_ID, type LibraryItemId } from '@kaya/game-library';
import { UnsavedChangesDialog } from '../components/dialogs/UnsavedChangesDialog';
import type { LibraryContextValue, LibraryProviderProps } from './library-types';
import { useLibrarySelection } from './useLibrarySelection';
import { useLibraryFileOps } from './useLibraryFileOps';
import { useLibraryItems } from './useLibraryItems';
import { useLibraryOpenGame } from './useLibraryOpenGame';
import { idsMovableTo, renameInList, reparentItems } from '../utils/libraryItemsPatch';
import { extractAnalysisInputsFromSgf } from '../utils/librarySgfAnalyses';

export type { LibraryContextValue, LibraryProviderProps };

const LibraryContext = createContext<LibraryContextValue | null>(null);

export function LibraryProvider({
  children,
  onFileOpen,
  getIsDirty,
  onSaveComplete,
  onLoadedFileRenamed,
}: LibraryProviderProps) {
  const {
    isInitialized,
    isLoading,
    items,
    stats,
    error,
    openIssue,
    setError,
    refresh,
    patchItems,
  } = useLibraryItems();
  // Selection and expansion state
  const {
    selectedId,
    selectedIds,
    expandedIds,
    setSelectedId,
    setSelectedIds,
    setExpandedIds,
    selectItem,
    toggleItemSelection,
    selectRange,
    clearSelection,
    replaceSelection,
    toggleExpanded,
    expandFolder,
    collapseFolder,
  } = useLibrarySelection(items);

  // The file in the editor: open, save, unsaved-changes question
  const {
    loadedFileId,
    clearLoadedFile,
    forgetLoadedFileIfGone,
    updateLoadedFile,
    openFile,
    saveCurrentGame,
    checkUnsavedChanges,
    unsavedChangesDialog,
  } = useLibraryOpenGame({ onFileOpen, getIsDirty, onSaveComplete, refresh, expandFolder });

  // File operations (download, import/export, copy-for-paste)
  const { importZip, exportZip, downloadFile, downloadFolder, downloadItems, duplicateItems } =
    useLibraryFileOps({ refresh, setError });

  // CRUD operations
  const createFolder = useCallback(
    async (name: string, parentId: LibraryItemId = ROOT_FOLDER_ID) => {
      const storage = getLibraryStorage();
      const folder = await storage.createFolder({ name, parentId });
      await refresh();
      if (parentId) {
        expandFolder(parentId);
      }
      return folder;
    },
    [refresh, expandFolder]
  );

  // SGF string → plain + analyses → new library file
  const createFile = useCallback(
    async (name: string, content: string, parentId: LibraryItemId = ROOT_FOLDER_ID) => {
      const storage = getLibraryStorage();
      // Do not flush the in-memory analysis cache here: createFile is also used
      // for import while another game may be open. Always move incoming KA that
      // names its model into `analyses`; unlabeled KA stays in the text until
      // a save — saveAnalysisToSgf gates writes/hydrate, not import.
      const { plain, analyses } = await extractAnalysisInputsFromSgf(content);
      const file = await storage.createFile({
        name,
        content: plain,
        parentId,
        analyses,
      });
      await refresh();
      if (parentId) {
        expandFolder(parentId);
      }
      return file;
    },
    [refresh, expandFolder]
  );

  const renameItem = useCallback(
    async (id: LibraryItemId, newName: string) => {
      const storage = getLibraryStorage();
      // Show the typed name at once. Refresh below replaces it when storage
      // sanitizes or uniquifies, and restores the old name if the write fails.
      patchItems(prev => renameInList(prev, id, newName));
      try {
        // Use the returned name: storage may sanitize or uniquify it.
        const renamed = await storage.renameItem({ itemId: id, newName });
        if (id === loadedFileId) {
          onLoadedFileRenamed?.(renamed.name);
        }
      } finally {
        await refresh();
      }
    },
    [patchItems, refresh, loadedFileId, onLoadedFileRenamed]
  );

  const moveItems = useCallback(
    async (ids: LibraryItemId[], newParentId: LibraryItemId) => {
      const storage = getLibraryStorage();
      // Destination may uniquify the name; remember if the open file's stored name changed.
      let loadedFileNewName: string | undefined;
      try {
        // The row moves before IndexedDB returns. A folder dropped onto itself
        // or its own child is left where it is; storage would reject that.
        patchItems(prev => reparentItems(prev, idsMovableTo(prev, ids, newParentId), newParentId));
        for (const id of ids) {
          // Use the returned name: storage may uniquify on collision in the destination.
          const moved = await storage.moveItem({ itemId: id, newParentId });
          if (id === loadedFileId) {
            loadedFileNewName = moved.name;
          }
        }
      } finally {
        // Refresh once, even after a partial failure, so the tree matches storage
        await refresh();
        if (newParentId) {
          expandFolder(newParentId);
        }
        // Same path as renameItem: keep the header session filename aligned.
        if (loadedFileNewName !== undefined) {
          onLoadedFileRenamed?.(loadedFileNewName);
        }
      }
    },
    [patchItems, refresh, expandFolder, loadedFileId, onLoadedFileRenamed]
  );

  const deleteItem = useCallback(
    async (id: LibraryItemId) => {
      const storage = getLibraryStorage();
      await storage.deleteItem(id);
      if (selectedId === id) {
        setSelectedId(null);
      }
      setSelectedIds(prev => {
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
      await forgetLoadedFileIfGone();
      await refresh();
    },
    [refresh, selectedId, forgetLoadedFileIfGone, setSelectedId, setSelectedIds]
  );

  const deleteItems = useCallback(
    async (ids: LibraryItemId[]) => {
      const storage = getLibraryStorage();
      for (const id of ids) {
        await storage.deleteItem(id);
      }
      await forgetLoadedFileIfGone();
      setSelectedId(null);
      setSelectedIds(new Set());
      await refresh();
    },
    [refresh, forgetLoadedFileIfGone, setSelectedId, setSelectedIds]
  );

  const updateFile = useCallback(
    async (id: LibraryItemId, content: string) => {
      const storage = getLibraryStorage();
      await storage.updateFile(id, content);
      await refresh();
    },
    [refresh]
  );

  const clearLibrary = useCallback(async () => {
    const storage = getLibraryStorage();
    await storage.clear();
    setSelectedId(null);
    clearLoadedFile();
    setExpandedIds(new Set());
    await refresh();
  }, [refresh, setSelectedId, clearLoadedFile, setExpandedIds]);

  const value = useMemo<LibraryContextValue>(
    () => ({
      isInitialized,
      isLoading,
      items,
      selectedId,
      selectedIds,
      expandedIds,
      loadedFileId,
      stats,
      error,
      openIssue,
      refresh,
      selectItem,
      toggleItemSelection,
      selectRange,
      clearSelection,
      replaceSelection,
      toggleExpanded,
      expandFolder,
      collapseFolder,
      createFolder,
      createFile,
      renameItem,
      moveItems,
      deleteItem,
      deleteItems,
      openFile,
      saveCurrentGame,
      updateFile,
      updateLoadedFile,
      importZip,
      exportZip,
      downloadFile,
      downloadFolder,
      downloadItems,
      clearLibrary,
      clearLoadedFile,
      duplicateItems,
      checkUnsavedChanges,
    }),
    [
      isInitialized,
      isLoading,
      items,
      selectedId,
      selectedIds,
      expandedIds,
      loadedFileId,
      stats,
      error,
      openIssue,
      refresh,
      selectItem,
      toggleItemSelection,
      selectRange,
      clearSelection,
      replaceSelection,
      toggleExpanded,
      expandFolder,
      collapseFolder,
      createFolder,
      createFile,
      renameItem,
      moveItems,
      deleteItem,
      deleteItems,
      openFile,
      saveCurrentGame,
      updateFile,
      updateLoadedFile,
      importZip,
      exportZip,
      downloadFile,
      downloadFolder,
      downloadItems,
      clearLibrary,
      clearLoadedFile,
      duplicateItems,
      checkUnsavedChanges,
    ]
  );

  return (
    <LibraryContext.Provider value={value}>
      {children}
      <UnsavedChangesDialog {...unsavedChangesDialog} />
    </LibraryContext.Provider>
  );
}

export function useLibrary(): LibraryContextValue {
  const context = useContext(LibraryContext);
  if (!context) {
    throw new Error('useLibrary must be used within a LibraryProvider');
  }
  return context;
}

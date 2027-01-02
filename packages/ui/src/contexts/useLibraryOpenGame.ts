/**
 * The library file open in the editor: which one it is, opening another, and
 * saving the game back with its analysis.
 */

import { useCallback, useRef, useState } from 'react';
import { getLibraryStorage, ROOT_FOLDER_ID, type LibraryItemId } from '@kaya/game-library';
import type { GameTree } from '@kaya/gametree';
import type { SgfDefect } from '@kaya/sgf';
import type { SGFProperty } from '../types/game';
import type { LibraryProviderProps } from './library-types';
import { openStoredGame, storedGameSave } from '../utils/storedGame';
import { sgfContainsKa } from '../utils/librarySgfAnalyses';
import {
  analysesFromLegacyKaContents,
  useApplyLibraryAnalysisOnOpen,
  usePersistLibraryGame,
  type AnalysisHydration,
} from './useLibraryAnalysisPersistence';
import { useSyncAnalysisCacheOnModelChange } from './useSyncAnalysisCacheOnModelChange';
import { useUnsavedChangesDialog } from './useUnsavedChangesDialog';

const LOADED_FILE_ID_KEY = 'kaya-library-loaded-file-id';

interface UseLibraryOpenGameParams extends Pick<
  LibraryProviderProps,
  'onFileOpen' | 'getIsDirty' | 'onSaveComplete'
> {
  refresh: () => Promise<void>;
  expandFolder: (id: LibraryItemId) => void;
}

export function useLibraryOpenGame({
  onFileOpen,
  getIsDirty,
  onSaveComplete,
  refresh,
  expandFolder,
}: UseLibraryOpenGameParams) {
  const [loadedFileId, setLoadedFileIdState] = useState<LibraryItemId | null>(() => {
    if (typeof window !== 'undefined') {
      const saved = localStorage.getItem(LOADED_FILE_ID_KEY);
      return saved ? saved : null;
    }
    return null;
  });
  // Plain SGF + optional analyses write from the live tree/cache (no IndexedDB).
  const persistLibraryGame = usePersistLibraryGame();
  // After open: fill live cache from embedded KA and the analyses store.
  const applyLibraryAnalysisOnOpen = useApplyLibraryAnalysisOnOpen();
  // Restored loadedFileId highlights the last open file, but the editor may
  // still hold autosave / a blank game. Only skip openFile once this session
  // has actually loaded that id into the tree.
  const openedContentIdRef = useRef<LibraryItemId | null>(null);
  // Shared with model-switch hydrate: superseded when the open file changes so
  // an in-flight one does not write into the next game's cache.
  const hydrationRef = useRef<AnalysisHydration>({ generation: 0, pending: Promise.resolve() });
  // Clear→hydrate live analysis when the AI model changes (needs open file id;
  // no flush of the previous model's cache — only explicit save writes it).
  useSyncAnalysisCacheOnModelChange(openedContentIdRef, loadedFileId, hydrationRef);

  /**
   * The editor now holds this library file, or none (`null`). Every change
   * goes through here: it cancels the hydrate of the game being left.
   */
  const setOpenFile = useCallback((id: LibraryItemId | null) => {
    hydrationRef.current.generation += 1;
    openedContentIdRef.current = id;
    setLoadedFileIdState(id);
    if (typeof window !== 'undefined') {
      if (id) {
        localStorage.setItem(LOADED_FILE_ID_KEY, String(id));
      } else {
        localStorage.removeItem(LOADED_FILE_ID_KEY);
      }
    }
  }, []);

  const clearLoadedFile = useCallback(() => setOpenFile(null), [setOpenFile]);

  // Deleting a folder deletes its files: drop the open file's id if it went too.
  const forgetLoadedFileIfGone = useCallback(async () => {
    if (loadedFileId && !(await getLibraryStorage().getItem(loadedFileId))) {
      clearLoadedFile();
    }
  }, [loadedFileId, clearLoadedFile]);

  const updateLoadedFile = useCallback(async () => {
    if (!loadedFileId) return false;

    // The save replaces the model's analyses row with what the cache holds.
    await hydrationRef.current.pending;
    const persisted = await persistLibraryGame();
    if (!persisted) return false;
    const { plain, analysis, replaceLegacyModelIds } = persisted;

    const storage = getLibraryStorage();

    // Need stored text so replaceFirstGame can keep sibling games.
    const existingFile = await storage.getItem(loadedFileId);
    const stored = existingFile?.type === 'file' ? await storage.getSgf(loadedFileId) : null;
    if (stored == null) {
      clearLoadedFile();
      return false;
    }

    // A collection keeps its other games as stored, damaged or not.
    // When persistence is on, `plain` is KA-free for the open game and
    // `analysis` rides along; when off, `plain` may still carry embedded KA.
    const merged = storedGameSave(stored, plain);

    // Progressive KA migration: if the open game (first tree) still embeds
    // KA, write every mid bucket into `analyses` (live cache overlays the
    // current model). Later games in a collection are left as stored.
    if (sgfContainsKa(stored) && analysis) {
      const analyses = await analysesFromLegacyKaContents(
        loadedFileId,
        stored,
        analysis,
        replaceLegacyModelIds
      );
      await storage.updateFile(loadedFileId, merged, {
        validation: 'tolerant',
        analyses,
      });
    } else {
      await storage.updateFile(loadedFileId, merged, {
        validation: 'tolerant',
        analysis,
      });
    }
    // Drop alias rows so the next export does not embed both mids.
    if (replaceLegacyModelIds && replaceLegacyModelIds.length > 0) {
      await storage.deleteAnalyses(loadedFileId, replaceLegacyModelIds);
    }
    await refresh();
    onSaveComplete?.();
    return true;
  }, [loadedFileId, refresh, clearLoadedFile, onSaveComplete, persistLibraryGame]);

  const { checkUnsavedChanges, dialog: unsavedChangesDialog } = useUnsavedChangesDialog({
    getIsDirty,
    canSave: !!loadedFileId,
    save: updateLoadedFile,
  });

  const openFile = useCallback(
    async (id: LibraryItemId): Promise<SgfDefect[]> => {
      // Same library id may only be highlighted from a prior session — reload
      // until this session has applied its content into the editor.
      if (id === loadedFileId && openedContentIdRef.current === id) {
        return [];
      }

      const canProceed = await checkUnsavedChanges();
      if (!canProceed) {
        return [];
      }

      const storage = getLibraryStorage();
      const item = await storage.getItem(id);
      if (!item || item.type !== 'file' || !onFileOpen) return [];

      const sgf = await storage.getSgf(id);
      if (sgf == null) return [];

      const nameWithExt = item.name.toLowerCase().endsWith('.sgf') ? item.name : `${item.name}.sgf`;
      // Cancel in-flight hydrate before the editor's game is replaced.
      hydrationRef.current.generation += 1;
      // Capture the tree loadSGFAsync returns — context is still the previous
      // game until React commits, so hydrate/extract must not read gameTree.
      let openedTree: GameTree<SGFProperty> | undefined;
      const defects = await openStoredGame(sgf, async content => {
        openedTree = await onFileOpen(content, nameWithExt);
      });
      // Marked as the open file only once the editor has it: a content the
      // editor refuses leaves the game in place, under its own name. And at
      // once, before the analysis is read: until then a save would write this
      // game over the file that was open before.
      setOpenFile(id);
      if (openedTree) {
        const { generation } = hydrationRef.current;
        hydrationRef.current.pending = applyLibraryAnalysisOnOpen(
          id,
          sgfContainsKa(sgf),
          openedTree,
          () => hydrationRef.current.generation !== generation
        );
        await hydrationRef.current.pending;
      }
      return defects;
    },
    [onFileOpen, loadedFileId, checkUnsavedChanges, setOpenFile, applyLibraryAnalysisOnOpen]
  );

  // live tree/cache → new library file, then mark it open
  const saveCurrentGame = useCallback(
    async (name: string, parentId: LibraryItemId = ROOT_FOLDER_ID) => {
      // Plain text + analysis from the live tree/cache so "save current game"
      // can commit both in one transaction (import-style createFile stays separate).
      await hydrationRef.current.pending;
      const persisted = await persistLibraryGame();
      if (!persisted) return null;
      const { plain, analysis } = persisted;

      const storage = getLibraryStorage();
      const file = await storage.createFile({
        name,
        content: plain,
        parentId,
        analyses: analysis ? [analysis] : undefined,
      });
      await refresh();
      if (parentId) {
        expandFolder(parentId);
      }
      // New library id for the same tree.
      setOpenFile(file.id);
      onSaveComplete?.();
      return file;
    },
    [persistLibraryGame, refresh, expandFolder, setOpenFile, onSaveComplete]
  );

  return {
    loadedFileId,
    clearLoadedFile,
    forgetLoadedFileIfGone,
    updateLoadedFile,
    openFile,
    saveCurrentGame,
    checkUnsavedChanges,
    unsavedChangesDialog,
  };
}

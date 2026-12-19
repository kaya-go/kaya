/**
 * Hooks for AppDropZone: Tauri native drag-drop and paste handling.
 */

import { useEffect, useCallback, MutableRefObject, useRef } from 'react';
import type { TFunction } from 'i18next';
import type { ImportResult } from '@kaya/game-library';
import { loadContentOrOGSUrl, isOGSUrl, getFilenameForSGF } from '../../services/ogsLoader';
import { isTauriApp, readClipboardText } from '@kaya/platform';
import { decodeSgf, isSgfValidationError } from '@kaya/sgf';
import type { ToastType } from '../ui/Toast';
import type { GameTreeContextValue } from '../../types/game';
import {
  formatImportResultError,
  formatImportResultWarning,
  formatLibraryFileImportError,
  formatSgfLoadError,
} from '../../utils/sgfLoadErrors';

const isTauri = isTauriApp();

// Check if the position is inside the library panel (ignoring overlay elements)
const isPositionInsideLibrary = (x: number, y: number): boolean => {
  const elements = document.elementsFromPoint(x, y);

  for (const el of elements) {
    if (el.closest('.app-dropzone-overlay')) continue;
    if (el.closest('.library-drop-zone')) continue;

    return el.closest('.library-panel') !== null;
  }
  return false;
};

/**
 * Store a dropped `.onnx` in the model library and say how it went. Web and
 * desktop drops both end here, so a drop behaves like the settings picker:
 * the file is deduplicated, persisted and selected.
 */
export async function uploadDroppedModel(
  file: File,
  uploadModel: (file: File) => Promise<void>,
  showToast: (message: string, type: ToastType) => void,
  t: TFunction
): Promise<void> {
  try {
    await uploadModel(file);
    showToast(t('aiConfig.modelUploadedSuccess'), 'success');
  } catch (error) {
    console.error('Failed to store AI model:', error);
    showToast(t('aiConfig.modelUploadFailed'), 'error');
  }
}

// --- Tauri drag-drop hook ---

interface UseTauriDragDropParams {
  updateDragState: (dragging: boolean) => void;
  updateLibraryState: (over: boolean) => void;
  isOverLibraryRef: MutableRefObject<boolean>;
  loadSGFAsync: GameTreeContextValue['loadSGFAsync'];
  setFileName: (name: string) => void;
  uploadModel: (file: File) => Promise<void>;
  clearLoadedFile: () => void;
  createFile: (name: string, content: string, folderId?: string) => Promise<unknown>;
  importZip: (buffer: ArrayBuffer) => Promise<ImportResult>;
  checkUnsavedChanges: () => Promise<boolean>;
  showToast: (message: string, type: ToastType) => void;
  t: TFunction;
}

export function useTauriDragDrop({
  updateDragState,
  updateLibraryState,
  isOverLibraryRef,
  loadSGFAsync,
  setFileName,
  uploadModel,
  clearLoadedFile,
  createFile,
  importZip,
  checkUnsavedChanges,
  showToast,
  t,
}: UseTauriDragDropParams) {
  // Guard to prevent duplicate drop processing
  const isProcessingDropRef = useRef(false);

  // Handle file load into current game (from path - Tauri only)
  const handleFileLoadFromPath = useCallback(
    async (filePath: string) => {
      try {
        if (isTauri) {
          const fs = await import('@tauri-apps/plugin-fs');

          if (filePath.endsWith('.onnx')) {
            const content = await fs.readFile(filePath);
            const fileName = filePath.split(/[\/\\]/).pop() || 'model.onnx';
            await uploadDroppedModel(new File([content], fileName), uploadModel, showToast, t);
            return;
          }

          const canProceed = await checkUnsavedChanges();
          if (!canProceed) return;

          const content = decodeSgf(await fs.readFile(filePath));
          await loadSGFAsync(content);
          const fileName = filePath.split(/[\/\\]/).pop() || 'unknown.sgf';
          setFileName(fileName);
          clearLoadedFile();
        }
      } catch (error) {
        console.error('Failed to load file:', error);
        showToast(formatSgfLoadError(error, t), 'error');
      }
    },
    [loadSGFAsync, setFileName, uploadModel, clearLoadedFile, checkUnsavedChanges, showToast, t]
  );

  // Handle file import to library (from path - Tauri only)
  const handleFileImportToLibrary = useCallback(
    async (filePath: string) => {
      try {
        if (isTauri) {
          const fs = await import('@tauri-apps/plugin-fs');

          if (filePath.endsWith('.sgf')) {
            const content = decodeSgf(await fs.readFile(filePath));
            const fileName = filePath.split(/[\/\\]/).pop() || 'unknown.sgf';
            await createFile(fileName, content);
          } else if (filePath.endsWith('.zip')) {
            const buffer = await fs.readFile(filePath);
            const result = await importZip(buffer.buffer);
            const message = formatImportResultError(result, t);
            if (message) showToast(message, 'error');
            const warning = formatImportResultWarning(result, t);
            if (warning) showToast(warning, 'info');
          } else {
            showToast(t('dropzone.unsupportedLibraryFile'), 'error');
            return;
          }
        }
      } catch (error) {
        console.error('Failed to import file to library:', error);
        showToast(formatLibraryFileImportError(error, t), 'error');
      }
    },
    [createFile, importZip, showToast, t]
  );

  // Setup Tauri file drop listener using webviewWindow API
  useEffect(() => {
    if (!isTauri) return;

    let unlistenDrop: (() => void) | undefined;

    const setupTauriListener = async () => {
      try {
        const { getCurrentWebviewWindow } = await import('@tauri-apps/api/webviewWindow');
        const currentWindow = getCurrentWebviewWindow();

        unlistenDrop = await currentWindow.onDragDropEvent((event: any) => {
          const payload = event.payload;

          if (payload.type === 'over') {
            const position = payload.position;
            if (position) {
              updateLibraryState(isPositionInsideLibrary(position.x, position.y));
            }
          } else if (payload.type === 'drop') {
            const paths = payload.paths as string[];

            if (!paths || paths.length === 0) {
              updateDragState(false);
              updateLibraryState(false);
              return;
            }

            if (isProcessingDropRef.current) {
              return;
            }
            isProcessingDropRef.current = true;

            const position = payload.position;
            let droppedOnLibrary = isOverLibraryRef.current;

            if (position) {
              droppedOnLibrary = isPositionInsideLibrary(position.x, position.y);
            }

            updateDragState(false);
            updateLibraryState(false);

            const filePath = paths[0];

            if (droppedOnLibrary) {
              if (filePath.endsWith('.sgf') || filePath.endsWith('.zip')) {
                handleFileImportToLibrary(filePath);
              } else {
                showToast(t('dropzone.unsupportedLibraryFile'), 'error');
              }
            } else {
              if (filePath.endsWith('.sgf') || filePath.endsWith('.onnx')) {
                handleFileLoadFromPath(filePath);
              } else {
                showToast(t('dropzone.unsupportedDesktopFile'), 'error');
              }
            }

            setTimeout(() => {
              isProcessingDropRef.current = false;
            }, 100);
          } else if (payload.type === 'enter') {
            isProcessingDropRef.current = false;
            if (payload.paths && payload.paths.length > 0) {
              updateDragState(true);
            }
          } else if (payload.type === 'leave' || payload.type === 'cancel') {
            updateDragState(false);
            updateLibraryState(false);
          }
        });
      } catch (error) {
        console.error('AppDropZone: Failed to setup Tauri listeners:', error);
      }
    };

    setupTauriListener();

    return () => {
      if (unlistenDrop) unlistenDrop();
    };
  }, [
    handleFileLoadFromPath,
    handleFileImportToLibrary,
    updateDragState,
    updateLibraryState,
    isOverLibraryRef,
    showToast,
    t,
  ]);
}

// --- Paste handler hook ---

interface UsePasteHandlerParams {
  loadSGFAsync: GameTreeContextValue['loadSGFAsync'];
  setFileName: (name: string) => void;
  clearLoadedFile: () => void;
  checkUnsavedChanges: () => Promise<boolean>;
  showToast: (message: string, type: ToastType) => void;
  t: TFunction;
}

export function usePasteHandler({
  loadSGFAsync,
  setFileName,
  clearLoadedFile,
  checkUnsavedChanges,
  showToast,
  t,
}: UsePasteHandlerParams) {
  // The text looked like SGF and was refused: say so. Anything else (a denied
  // clipboard read, a failed download) stays in the console, as before.
  const reportPasteFailure = useCallback(
    (error: unknown) => {
      console.error('Failed to load pasted content:', error);
      if (isSgfValidationError(error)) showToast(formatSgfLoadError(error, t), 'error');
    },
    [showToast, t]
  );

  // Global paste event handler for SGF content and OGS URLs
  useEffect(() => {
    const handlePaste = async (e: ClipboardEvent) => {
      const target = e.target as HTMLElement;
      if (
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target.isContentEditable ||
        target.closest('[contenteditable="true"]')
      ) {
        return;
      }

      const clipboardText = e.clipboardData?.getData('text/plain');
      if (!clipboardText?.trim()) return;

      const trimmed = clipboardText.trim();
      const looksLikeSGF = trimmed.startsWith('(');
      const looksLikeOGSUrl = isOGSUrl(trimmed);

      if (!looksLikeSGF && !looksLikeOGSUrl) {
        return;
      }

      e.preventDefault();

      try {
        const canProceed = await checkUnsavedChanges();
        if (!canProceed) return;

        const result = await loadContentOrOGSUrl(trimmed);
        await loadSGFAsync(result.sgf);
        setFileName(getFilenameForSGF(result));
        clearLoadedFile();
      } catch (error) {
        reportPasteFailure(error);
      }
    };

    document.addEventListener('paste', handlePaste);
    return () => document.removeEventListener('paste', handlePaste);
  }, [loadSGFAsync, setFileName, clearLoadedFile, checkUnsavedChanges, reportPasteFailure]);

  // Cmd+V / Ctrl+V fallback for Tauri, read through the clipboard plugin. On
  // macOS it runs before the Edit menu's Paste item, and its preventDefault
  // keeps that item from firing a second paste event. Never on the web: the
  // paste event above already carries the text, and reading the clipboard here
  // cancelled that event and asked for clipboard permission on every Ctrl+V.
  useEffect(() => {
    if (!isTauriApp()) return;

    const handleKeyDown = async (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'v') {
        const target = e.target as HTMLElement;
        if (
          target instanceof HTMLInputElement ||
          target instanceof HTMLTextAreaElement ||
          target.isContentEditable ||
          target.closest('[contenteditable="true"]')
        ) {
          return;
        }

        e.preventDefault();

        try {
          const clipboardText = await readClipboardText();
          if (!clipboardText?.trim()) return;

          const trimmed = clipboardText.trim();
          const looksLikeSGF = trimmed.startsWith('(');
          const looksLikeOGSUrl = isOGSUrl(trimmed);

          if (!looksLikeSGF && !looksLikeOGSUrl) {
            return;
          }

          const canProceed = await checkUnsavedChanges();
          if (!canProceed) return;

          const result = await loadContentOrOGSUrl(trimmed);
          await loadSGFAsync(result.sgf);
          setFileName(getFilenameForSGF(result));
          clearLoadedFile();
        } catch (error) {
          reportPasteFailure(error);
        }
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [loadSGFAsync, setFileName, clearLoadedFile, checkUnsavedChanges, reportPasteFailure]);
}

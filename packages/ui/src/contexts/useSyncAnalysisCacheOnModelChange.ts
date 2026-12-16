/**
 * On AI model switch: clear the live analysis cache, then load this model's
 * row from the library analyses store when one exists.
 * Lives under LibraryProvider (has the open file id) and GameTreeProvider.
 *
 * In-flight hydrate is keyed by `hydrateGenRef`: this hook bumps it on each
 * real model switch; LibraryProvider bumps it when the open file changes so a
 * superseded hydrate does not write into the next game's shared cache.
 */

import { useEffect, useRef } from 'react';
import type { MutableRefObject, RefObject } from 'react';
import { DEFAULT_KOMI } from '@kaya/ai-engine';
import { getLibraryStorage } from '@kaya/game-library';
import type { LibraryItemId } from '@kaya/game-library';
import { useAIEngine } from './AIEngineContext';
import { useGameTreeSelector } from './selectors/useGameTreeSelector';
import { hydrateAnalysisCacheForModel, resolveAnalysisModelId } from '../utils/libraryAnalyses';

/**
 * @param openedFileIdRef - library file whose content is actually in the
 *   editor this session (`openedContentIdRef` in LibraryProvider). Prefer this
 *   over `loadedFileId` when set.
 * @param loadedFileId - localStorage-restored highlight; used after refresh
 *   when the session has not re-opened yet (`openedFileIdRef` is still null).
 *   Same association save already trusts via `updateLoadedFile`.
 * @param hydrateGenRef - shared generation; ++ on model switch here and on
 *   open/clear in LibraryProvider to cancel in-flight hydrate.
 */
export function useSyncAnalysisCacheOnModelChange(
  openedFileIdRef: RefObject<LibraryItemId | null>,
  loadedFileId: LibraryItemId | null,
  hydrateGenRef: MutableRefObject<number>
): void {
  const { queue } = useAIEngine();
  const {
    customAIModel,
    gameTree,
    gameInfo,
    analysisCache,
    updateAnalysisCacheSize,
    setAnalysisResult,
    markAnalysisClean,
    aiSettings,
  } = useGameTreeSelector(ctx => ({
    customAIModel: ctx.customAIModel,
    gameTree: ctx.gameTree,
    gameInfo: ctx.gameInfo,
    analysisCache: ctx.analysisCache,
    updateAnalysisCacheSize: ctx.updateAnalysisCacheSize,
    setAnalysisResult: ctx.setAnalysisResult,
    markAnalysisClean: ctx.markAnalysisClean,
    aiSettings: ctx.aiSettings,
  }));

  // null when no model is selected — clear without hydrate.
  const currentModelKey = customAIModel
    ? resolveAnalysisModelId({
        name: customAIModel.name,
        quantization: customAIModel.quantization,
      })
    : null;

  const prevModelKeyRef = useRef<string | null | undefined>(undefined);
  // Latest highlight for isStale — avoid closing over a stale loadedFileId.
  const loadedFileIdRef = useRef(loadedFileId);
  loadedFileIdRef.current = loadedFileId;

  useEffect(() => {
    // Skip the first run so open/hydrate is not raced by a spurious switch.
    if (prevModelKeyRef.current === undefined) {
      prevModelKeyRef.current = currentModelKey;
      return;
    }

    if (prevModelKeyRef.current === currentModelKey) return;

    // Model library resolves after mount: null → first real key is "became
    // available", not a user switch. Clearing here would wipe auto-save / open
    // KA that already filled the cache (same skip as the old prevModelRef ===
    // null guard in AIAnalysisContext).
    if (prevModelKeyRef.current === null && currentModelKey !== null) {
      prevModelKeyRef.current = currentModelKey;
      return;
    }

    prevModelKeyRef.current = currentModelKey;
    const gen = ++hydrateGenRef.current;
    // Prefer this-session open; fall back to restored highlight after refresh.
    const fileId = openedFileIdRef.current ?? loadedFileIdRef.current;
    // Capture tree/komi at switch time — open must not re-enter this effect.
    const tree = gameTree;
    const dimensions = gameInfo;
    const komi = gameInfo.komi ?? DEFAULT_KOMI;
    const persist = aiSettings.saveAnalysisToSgf;
    const effectiveFileId = () => openedFileIdRef.current ?? loadedFileIdRef.current;
    const isStale = () => gen !== hydrateGenRef.current || effectiveFileId() !== fileId;

    // Stop in-flight work before mutating the shared cache map.
    queue?.cancelAll();
    analysisCache.current.clear();

    void (async () => {
      try {
        // Only load when IndexedDB already has this exact model row.
        if (persist && fileId && currentModelKey && tree) {
          const n = await hydrateAnalysisCacheForModel(
            getLibraryStorage(),
            fileId,
            currentModelKey,
            tree,
            analysisCache.current,
            dimensions,
            komi,
            isStale
          );
          if (isStale()) return;
          if (n > 0) {
            console.log(
              `[Library] Hydrated ${n} analysed positions after switch to ${currentModelKey}`
            );
          }
        }
      } catch (err) {
        if (isStale()) return;
        console.warn('[Library] Failed to hydrate analysis cache on model switch:', err);
        analysisCache.current.clear();
      } finally {
        if (isStale()) return;
        updateAnalysisCacheSize();
        setAnalysisResult(null);
        markAnalysisClean();
      }
    })();
    // gameTree / gameInfo read at switch time only — opening another file must
    // not re-enter (LibraryProvider bumps hydrateGenRef to cancel instead).
    // eslint-disable-next-line react-hooks/exhaustive-deps -- see above
  }, [
    currentModelKey,
    openedFileIdRef,
    hydrateGenRef,
    queue,
    aiSettings.saveAnalysisToSgf,
    analysisCache,
    updateAnalysisCacheSize,
    setAnalysisResult,
    markAnalysisClean,
  ]);
}

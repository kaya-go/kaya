/**
 * On AI model switch: clear the live analysis cache, then load this model's
 * row from the library analyses store when one exists.
 * Lives under LibraryProvider (has the open file id) and GameTreeProvider.
 */

import { useEffect, useRef } from 'react';
import type { RefObject } from 'react';
import { DEFAULT_KOMI } from '@kaya/ai-engine';
import { getLibraryStorage } from '@kaya/game-library';
import type { LibraryItemId } from '@kaya/game-library';
import { useAIEngine } from './AIEngineContext';
import { useGameTreeSelector } from './selectors/useGameTreeSelector';
import { hydrateAnalysisCacheForModel, resolveAnalysisModelId } from '../utils/libraryAnalyses';

/**
 * @param openedFileIdRef - library file whose content is actually in the
 *   editor this session (`openedContentIdRef` in LibraryProvider). Not the
 *   localStorage highlight alone — a restored id without an open must not
 *   hydrate against the wrong game.
 */
export function useSyncAnalysisCacheOnModelChange(
  openedFileIdRef: RefObject<LibraryItemId | null>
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
  const switchGenRef = useRef(0);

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
    const gen = ++switchGenRef.current;
    const fileId = openedFileIdRef.current;
    const persist = aiSettings.saveAnalysisToSgf;
    const komi = gameInfo.komi ?? DEFAULT_KOMI;

    // Stop in-flight work before mutating the shared cache map.
    queue?.cancelAll();
    analysisCache.current.clear();

    void (async () => {
      try {
        // Only load when IndexedDB already has this exact model row.
        if (persist && fileId && currentModelKey && gameTree) {
          const n = await hydrateAnalysisCacheForModel(
            getLibraryStorage(),
            fileId,
            currentModelKey,
            gameTree,
            analysisCache.current,
            gameInfo,
            komi
          );
          if (gen !== switchGenRef.current) return;
          if (n > 0) {
            console.log(
              `[Library] Hydrated ${n} analysed positions after switch to ${currentModelKey}`
            );
          }
        }
      } catch (err) {
        if (gen !== switchGenRef.current) return;
        console.warn('[Library] Failed to hydrate analysis cache on model switch:', err);
        analysisCache.current.clear();
      } finally {
        if (gen !== switchGenRef.current) return;
        updateAnalysisCacheSize();
        setAnalysisResult(null);
        markAnalysisClean();
      }
    })();
  }, [
    currentModelKey,
    openedFileIdRef,
    queue,
    aiSettings.saveAnalysisToSgf,
    analysisCache,
    gameTree,
    gameInfo,
    updateAnalysisCacheSize,
    setAnalysisResult,
    markAnalysisClean,
  ]);
}

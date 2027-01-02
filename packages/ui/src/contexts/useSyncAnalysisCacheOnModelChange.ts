/**
 * On AI model switch: clear the live analysis cache, then load this model's
 * row from the library analyses store when one exists.
 * Lives under LibraryProvider (has the open file id) and GameTreeProvider.
 *
 * In-flight hydrate is keyed by the shared `AnalysisHydration` generation: this
 * hook bumps it on each model change, the open game when the file changes, so
 * a superseded hydrate does not write into the next game's shared cache.
 */

import { useEffect, useRef } from 'react';
import type { MutableRefObject, RefObject } from 'react';
import { DEFAULT_KOMI } from '@kaya/ai-engine';
import { getLibraryStorage } from '@kaya/game-library';
import type { LibraryItemId } from '@kaya/game-library';
import { useAIEngine } from './AIEngineContext';
import { useGameTreeSelector } from './selectors/useGameTreeSelector';
import type { AnalysisHydration } from './useLibraryAnalysisPersistence';
import { analysisModelLookupIds, hydrateAnalysisCacheForModel } from '../utils/libraryAnalyses';
import { canonicalId } from '../services/modelIds';

/**
 * @param openedFileIdRef - library file whose content is actually in the
 *   editor this session (`openedContentIdRef` in LibraryProvider). Prefer this
 *   over `loadedFileId` when set.
 * @param loadedFileId - localStorage-restored highlight; used after refresh
 *   when the session has not re-opened yet (`openedFileIdRef` is still null).
 *   Same association save already trusts via `updateLoadedFile`.
 * @param hydrationRef - shared with the open game (`useLibraryOpenGame`): the
 *   generation is bumped on a model switch here and on open/clear there, and
 *   a save waits for `pending`.
 */
export function useSyncAnalysisCacheOnModelChange(
  openedFileIdRef: RefObject<LibraryItemId | null>,
  loadedFileId: LibraryItemId | null,
  hydrationRef: MutableRefObject<AnalysisHydration>
): void {
  const { queue } = useAIEngine();
  const {
    customAIModel,
    gameTree,
    gameInfo,
    analysisCache,
    setAnalysisResult,
    markAnalysisClean,
    aiSettings,
  } = useGameTreeSelector(ctx => ({
    customAIModel: ctx.customAIModel,
    gameTree: ctx.gameTree,
    gameInfo: ctx.gameInfo,
    analysisCache: ctx.analysisCache,
    setAnalysisResult: ctx.setAnalysisResult,
    markAnalysisClean: ctx.markAnalysisClean,
    aiSettings: ctx.aiSettings,
  }));

  // null when no model is selected — clear without hydrate.
  const currentModelKey = customAIModel ? canonicalId(customAIModel) : null;

  const prevModelKeyRef = useRef<string | null | undefined>(undefined);
  const hadModelRef = useRef(false);
  // Latest highlight for isStale — avoid closing over a stale loadedFileId.
  const loadedFileIdRef = useRef(loadedFileId);
  loadedFileIdRef.current = loadedFileId;
  const customAIModelRef = useRef(customAIModel);
  customAIModelRef.current = customAIModel;

  useEffect(() => {
    const prevModelKey = prevModelKeyRef.current;
    prevModelKeyRef.current = currentModelKey;
    // The first run only records the model: there is nothing to switch from.
    if (prevModelKey === undefined || prevModelKey === currentModelKey) {
      if (currentModelKey !== null) hadModelRef.current = true;
      return;
    }

    // The model library resolves after mount, and a first model may be
    // downloaded much later. That is not a switch: what the cache holds came
    // from the autosave or from embedded KA, and stays. But a file opened in
    // the meantime could not read its row, and saving it would replace the row
    // with a cache that never had it: read it now.
    const isFirstModel = !hadModelRef.current;
    hadModelRef.current = true;
    if (isFirstModel && !openedFileIdRef.current) return;

    const gen = ++hydrationRef.current.generation;
    // Prefer this-session open; fall back to restored highlight after refresh.
    const fileId = openedFileIdRef.current ?? loadedFileIdRef.current;
    // Capture tree/komi at switch time — open must not re-enter this effect.
    const tree = gameTree;
    const dimensions = gameInfo;
    const komi = gameInfo.komi ?? DEFAULT_KOMI;
    const persist = aiSettings.saveAnalysisToSgf;
    const effectiveFileId = () => openedFileIdRef.current ?? loadedFileIdRef.current;
    const isStale = () => gen !== hydrationRef.current.generation || effectiveFileId() !== fileId;

    if (!isFirstModel) {
      // Stop in-flight work before mutating the shared cache map.
      queue?.cancelAll();
      analysisCache.current.clear();
    }

    hydrationRef.current.pending = (async () => {
      try {
        // Load the current model row, or an alias row from before the id change.
        const model = customAIModelRef.current;
        if (persist && fileId && currentModelKey && tree && model) {
          const n = await hydrateAnalysisCacheForModel(
            getLibraryStorage(),
            fileId,
            analysisModelLookupIds(model),
            tree,
            analysisCache.current,
            dimensions,
            komi,
            isStale
          );
          if (n > 0) {
            console.log(
              `[Library] Hydrated ${n} analysed positions after switch to ${currentModelKey}`
            );
          }
        }
      } catch (err) {
        console.warn('[Library] Failed to hydrate analysis cache on model switch:', err);
      }
      if (isStale()) return;
      if (!isFirstModel) setAnalysisResult(null);
      markAnalysisClean();
    })();
    // gameTree / gameInfo read at switch time only — opening another file must
    // not re-enter (the open game bumps the generation to cancel instead).
    // eslint-disable-next-line react-hooks/exhaustive-deps -- see above
  }, [
    currentModelKey,
    openedFileIdRef,
    hydrationRef,
    queue,
    aiSettings.saveAnalysisToSgf,
    analysisCache,
    setAnalysisResult,
    markAnalysisClean,
  ]);
}

/**
 * Persist / restore library analyses for the open file.
 *
 * Lives under GameTreeProvider so it can see the analysis cache and the
 * selected model. `saveAnalysisToSgf` gates writes and store hydrate the same
 * way it gated KA embed/extract before the analyses store existed.
 *
 * Open policy (progressive KA migration, live cache = one model):
 * - `contents` still has `KA` → extract unlabeled (no mid) via
 *   `extractAnalysisFromTree` without prefer. Do not read store. Save splits
 *   every mid bucket into `analyses` and overlays the live cache.
 * - plain `contents` → hydrate only a strict current-model row from
 *   `analyses`; missing row → empty cache.
 */

import { useCallback } from 'react';
import { DEFAULT_KOMI } from '@kaya/ai-engine';
import { getLibraryStorage } from '@kaya/game-library';
import type { AnalysisInput, LibraryItemId } from '@kaya/game-library';
import { stringify as stringifySGF, withUtf8Charset } from '@kaya/sgf';
import { useGameTreeSelector } from './selectors/useGameTreeSelector';
import {
  analysisCacheToInput,
  hydrateAnalysisCacheForModel,
  resolveAnalysisModelId,
} from '../utils/libraryAnalyses';
import { extractAnalysesFromSgf } from '../utils/librarySgfAnalyses';
import { extractAnalysisFromTree, stripKaFromNode } from '../utils/sgfAnalysis';

function useCurrentAnalysisModelId(): string {
  return useGameTreeSelector(ctx => {
    const selected = ctx.selectedModelId
      ? ctx.modelLibrary.find(m => m.id === ctx.selectedModelId)
      : undefined;
    const fromSelected = selected
      ? resolveAnalysisModelId({
          name: selected.name,
          quantization: selected.quantization,
        })
      : null;
    if (fromSelected) return fromSelected;
    return resolveAnalysisModelId({
      name: ctx.customAIModel?.name,
      quantization: ctx.customAIModel?.quantization,
    });
  });
}

type LibraryGamePersist = {
  plain: string;
  /** Present when analysis persistence is on; storage stamps `fileId`. */
  analysis?: AnalysisInput;
};

/**
 * Build plain game text + analyses write from the live tree and cache.
 * Drops KA on a tree copy before stringify (no inject→strip). Does not
 * touch IndexedDB — callers pass `analysis` / `analyses` into `updateFile` /
 * `createFile`. Returns null when there is no exportable tree.
 */
export function usePersistLibraryGame() {
  const modelId = useCurrentAnalysisModelId();
  const { gameTree, rootId, analysisCache, aiSettings } = useGameTreeSelector(ctx => ({
    gameTree: ctx.gameTree,
    rootId: ctx.rootId,
    analysisCache: ctx.analysisCache,
    aiSettings: ctx.aiSettings,
  }));

  return useCallback(async (): Promise<LibraryGamePersist | null> => {
    if (!gameTree || rootId === null) return null;
    const rootNode = gameTree.get(rootId);
    if (!rootNode) return null;

    const plain = stringifySGF([withUtf8Charset(stripKaFromNode(rootNode))]);
    if (!aiSettings.saveAnalysisToSgf) {
      return { plain };
    }
    const analysis = await analysisCacheToInput(modelId, analysisCache.current);
    return { plain, analysis };
  }, [aiSettings.saveAnalysisToSgf, analysisCache, gameTree, modelId, rootId]);
}

/**
 * After the editor has loaded a library SGF: fill analysis from embedded `KA`
 * (progressive: unlabeled, no prefer) or from the analyses store when plain.
 * Always resets the analysis dirty baseline so a successful open is clean.
 */
export function useApplyLibraryAnalysisOnOpen() {
  const modelId = useCurrentAnalysisModelId();
  const { gameTree, gameInfo, analysisCache, updateAnalysisCacheSize, aiSettings, setIsDirty } =
    useGameTreeSelector(ctx => ({
      gameTree: ctx.gameTree,
      gameInfo: ctx.gameInfo,
      analysisCache: ctx.analysisCache,
      updateAnalysisCacheSize: ctx.updateAnalysisCacheSize,
      aiSettings: ctx.aiSettings,
      setIsDirty: ctx.setIsDirty,
    }));

  return useCallback(
    async (fileId: LibraryItemId, fromKa: boolean) => {
      if (!aiSettings.saveAnalysisToSgf || !gameTree) {
        setIsDirty(false);
        return;
      }

      const komi = gameInfo.komi ?? DEFAULT_KOMI;

      if (fromKa) {
        // Progressive KA migration: contents still has KA (no mid). Omit
        // prefer so extract takes unlabeled; mid must match if prefer were set.
        analysisCache.current.clear();
        const n = extractAnalysisFromTree(gameTree, analysisCache.current, gameInfo, komi);
        if (n > 0) {
          console.log(`[Library] Loaded ${n} analysed positions from embedded KA`);
          updateAnalysisCacheSize();
        }
      } else {
        try {
          const n = await hydrateAnalysisCacheForModel(
            getLibraryStorage(),
            fileId,
            modelId,
            gameTree,
            analysisCache.current,
            gameInfo,
            komi
          );
          if (n > 0) {
            console.log(`[Library] Hydrated ${n} analysed positions for model ${modelId}`);
            updateAnalysisCacheSize();
          }
        } catch (err) {
          console.warn('[Library] Failed to hydrate analyses:', err);
        }
      }

      // Clean baseline after KA extract or store hydrate — not before.
      setIsDirty(false);
    },
    [
      aiSettings.saveAnalysisToSgf,
      analysisCache,
      gameInfo,
      gameTree,
      modelId,
      setIsDirty,
      updateAnalysisCacheSize,
    ]
  );
}

/**
 * When `contents` still embeds `KA`, build every model row from that text and
 * overlay the live cache for the current model — progressive split on save.
 */
export async function analysesFromLegacyKaContents(
  fileId: LibraryItemId,
  storedSgf: string,
  current: AnalysisInput | undefined
): Promise<AnalysisInput[]> {
  const { records } = await extractAnalysesFromSgf(fileId, storedSgf);
  const byModel = new Map<string, AnalysisInput>();
  for (const record of records) {
    const { fileId: _id, ...input } = record;
    byModel.set(input.modelId, input);
  }
  if (current) {
    byModel.set(current.modelId, current);
  }
  return [...byModel.values()];
}

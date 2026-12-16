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
import type { GameTree } from '@kaya/gametree';
import {
  extractGameInfo as extractGameInfoFromSGF,
  stringify as stringifySGF,
  withUtf8Charset,
} from '@kaya/sgf';
import { useGameTreeSelector } from './selectors/useGameTreeSelector';
import {
  analysisCacheToInput,
  hydrateAnalysisCacheForModel,
  resolveAnalysisModelId,
} from '../utils/libraryAnalyses';
import { extractAnalysesFromSgf } from '../utils/librarySgfAnalyses';
import { extractAnalysisFromTree, stripKaFromNode } from '../utils/sgfAnalysis';
import type { SGFProperty } from '../types/game';

function useCurrentAnalysisModelId(): string | null {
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
 * Build game text + analyses write from the live tree and cache.
 * When persistence is on and a model id exists: strip KA and return an
 * `analysis` row (no inject→strip). When off or no model: leave any KA on
 * the tree alone — we are not writing `analyses`, so stripping would destroy
 * unmigrated embedded analysis with no store copy. Does not touch IndexedDB —
 * callers pass `analysis` / `analyses` into `updateFile` / `createFile`.
 * Returns null when there is no exportable tree.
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

    if (!aiSettings.saveAnalysisToSgf || !modelId) {
      // Preserve KA still on the nodes — not migrating into `analyses`.
      return { plain: stringifySGF([withUtf8Charset(rootNode)]) };
    }
    const plain = stringifySGF([withUtf8Charset(stripKaFromNode(rootNode))]);
    const analysis = await analysisCacheToInput(modelId, analysisCache.current);
    return { plain, analysis };
  }, [aiSettings.saveAnalysisToSgf, analysisCache, gameTree, modelId, rootId]);
}

/**
 * After the editor has loaded a library SGF: fill analysis from embedded `KA`
 * (progressive: unlabeled, no prefer) or from the analyses store when plain.
 *
 * `tree` must be the tree `loadSGFAsync` just returned — context still holds
 * the previous game until React commits. Only bumps the analysis clean
 * baseline (`markAnalysisClean`); never `setIsDirty(false)`, which would
 * re-point `cleanTreeRef` at a stale tree and mark the open file dirty.
 */
export function useApplyLibraryAnalysisOnOpen() {
  const modelId = useCurrentAnalysisModelId();
  const { analysisCache, updateAnalysisCacheSize, aiSettings, markAnalysisClean } =
    useGameTreeSelector(ctx => ({
      analysisCache: ctx.analysisCache,
      updateAnalysisCacheSize: ctx.updateAnalysisCacheSize,
      aiSettings: ctx.aiSettings,
      markAnalysisClean: ctx.markAnalysisClean,
    }));

  return useCallback(
    async (fileId: LibraryItemId, fromKa: boolean, tree: GameTree<SGFProperty>) => {
      if (!aiSettings.saveAnalysisToSgf) {
        return;
      }

      const gameInfo = extractGameInfoFromSGF(tree.root);
      const komi = gameInfo.komi ?? DEFAULT_KOMI;

      if (fromKa) {
        // Progressive KA migration: contents still has KA (no mid). Omit
        // prefer so extract takes unlabeled; mid must match if prefer were set.
        analysisCache.current.clear();
        const n = extractAnalysisFromTree(tree, analysisCache.current, gameInfo, komi);
        if (n > 0) {
          console.log(`[Library] Loaded ${n} analysed positions from embedded KA`);
          updateAnalysisCacheSize();
        }
      } else if (modelId) {
        try {
          const n = await hydrateAnalysisCacheForModel(
            getLibraryStorage(),
            fileId,
            modelId,
            tree,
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

      // Analysis baseline only — loadSGFAsync already marked the tree clean.
      markAnalysisClean();
    },
    [
      aiSettings.saveAnalysisToSgf,
      analysisCache,
      markAnalysisClean,
      modelId,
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

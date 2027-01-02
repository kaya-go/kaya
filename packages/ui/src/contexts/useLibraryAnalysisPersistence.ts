/**
 * Persist / restore library analyses for the open file.
 *
 * Lives under GameTreeProvider so it can see the analysis cache and the
 * selected model. `saveAnalysisToSgf` gates writes and store hydrate the same
 * way it gated KA embed/extract before the analyses store existed.
 *
 * Open policy (progressive KA migration, live cache = one model):
 * - `contents` still has `KA` → extract unlabeled (no mid) via
 *   `extractAnalysisFromTree` without prefer. Save splits every mid bucket
 *   into `analyses` and overlays the live cache.
 * - then hydrate the strict current-model row from `analyses`, if any.
 *
 * A save replaces the current model's row with what the live cache holds, so
 * it waits for the hydrate that is filling that cache (`AnalysisHydration`).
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
import { useGameTreeGetter, useGameTreeSelector } from './selectors/useGameTreeSelector';
import {
  analysisCacheToInput,
  analysisModelLookupIds,
  hydrateAnalysisCacheForModel,
  legacyAnalysisModelIds,
} from '../utils/libraryAnalyses';
import { canonicalId } from '../services/modelIds';
import { extractAnalysesFromSgf } from '../utils/librarySgfAnalyses';
import { extractAnalysisFromTree, stripKaFromNode } from '../utils/sgfAnalysis';
import type { GameTreeContextValue, SGFProperty } from '../types/game';

/**
 * The hydrate filling the live cache from the library, at most one at a time.
 * Bumping `generation` cancels the one in flight; `pending` settles, and never
 * rejects, once the cache holds what the store had.
 */
export interface AnalysisHydration {
  generation: number;
  pending: Promise<void>;
}

function analysisModelFromContext(ctx: GameTreeContextValue): {
  id: string;
  lookupIds: string[];
  replaceLegacyModelIds: string[];
} | null {
  const selected = ctx.selectedModelId
    ? ctx.modelLibrary.find(m => m.id === ctx.selectedModelId)
    : undefined;
  const model = selected ?? ctx.customAIModel;
  if (!model?.id) return null;
  return {
    id: canonicalId(model),
    lookupIds: analysisModelLookupIds(model),
    replaceLegacyModelIds: legacyAnalysisModelIds(model),
  };
}

/** Canonical storage id of the selected model; a string so the selector stays stable. */
function useCurrentAnalysisModelId(): string | null {
  return useGameTreeSelector(ctx => analysisModelFromContext(ctx)?.id ?? null);
}

type LibraryGamePersist = {
  plain: string;
  /** Present when analysis persistence is on; storage stamps `fileId`. */
  analysis?: AnalysisInput;
  /** Alias analysis keys to drop after the current model row is written. */
  replaceLegacyModelIds?: string[];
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
  const getGameTree = useGameTreeGetter();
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

    const modelIdInfo = analysisModelFromContext(getGameTree());
    if (!aiSettings.saveAnalysisToSgf || !modelId || !modelIdInfo) {
      // Preserve KA still on the nodes — not migrating into `analyses`.
      return { plain: stringifySGF([withUtf8Charset(rootNode)]) };
    }
    const plain = stringifySGF([withUtf8Charset(stripKaFromNode(rootNode))]);
    const analysis = await analysisCacheToInput(modelIdInfo.id, analysisCache.current);
    return {
      plain,
      analysis,
      replaceLegacyModelIds: modelIdInfo.replaceLegacyModelIds,
    };
  }, [aiSettings.saveAnalysisToSgf, analysisCache, gameTree, getGameTree, modelId, rootId]);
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
  const getGameTree = useGameTreeGetter();
  const { analysisCache, aiSettings, markAnalysisClean } = useGameTreeSelector(ctx => ({
    analysisCache: ctx.analysisCache,
    aiSettings: ctx.aiSettings,
    markAnalysisClean: ctx.markAnalysisClean,
  }));

  return useCallback(
    async (
      fileId: LibraryItemId,
      fromKa: boolean,
      tree: GameTree<SGFProperty>,
      isStale: () => boolean
    ) => {
      if (!aiSettings.saveAnalysisToSgf) {
        return;
      }

      // The game is already in the editor: analysis that cannot be read leaves
      // it open without, as a plain load does.
      try {
        const gameInfo = extractGameInfoFromSGF(tree.root);
        const komi = gameInfo.komi ?? DEFAULT_KOMI;

        if (fromKa) {
          // Progressive KA migration: contents still has KA (no mid). Omit
          // prefer so extract takes unlabeled; mid must match if prefer were set.
          const n = extractAnalysisFromTree(tree, analysisCache.current, gameInfo, komi);
          if (n > 0) console.log(`[Library] Loaded ${n} analysed positions from embedded KA`);
        }
        // Also after KA: an import moves labeled values to the store and leaves
        // unlabeled ones in the text, and a save replaces the whole row.
        const modelIdInfo = analysisModelFromContext(getGameTree());
        if (modelIdInfo) {
          const n = await hydrateAnalysisCacheForModel(
            getLibraryStorage(),
            fileId,
            modelIdInfo.lookupIds,
            tree,
            analysisCache.current,
            gameInfo,
            komi,
            isStale
          );
          if (n > 0) {
            console.log(`[Library] Hydrated ${n} analysed positions for model ${modelIdInfo.id}`);
          }
        }
      } catch (err) {
        console.warn('[Library] Failed to load analysis:', err);
      }
      if (isStale()) return;

      // Analysis baseline only — loadSGFAsync already marked the tree clean.
      markAnalysisClean();
    },
    [aiSettings.saveAnalysisToSgf, analysisCache, getGameTree, markAnalysisClean]
  );
}

/**
 * When `contents` still embeds `KA`, build every model row from that text and
 * overlay the live cache for the current model — progressive split on save.
 */
export async function analysesFromLegacyKaContents(
  fileId: LibraryItemId,
  storedSgf: string,
  current: AnalysisInput | undefined,
  replaceLegacyModelIds: readonly string[] = []
): Promise<AnalysisInput[]> {
  const { records } = await extractAnalysesFromSgf(fileId, storedSgf);
  const byModel = new Map<string, AnalysisInput>();
  for (const record of records) {
    const { fileId: _id, ...input } = record;
    byModel.set(input.modelId, input);
  }
  if (current) {
    // The live cache is the current model: drop alias keys so a later save
    // does not keep both the legacy `mid` and the canonical storage id.
    for (const id of replaceLegacyModelIds) byModel.delete(id);
    byModel.set(current.modelId, current);
  }
  return [...byModel.values()];
}

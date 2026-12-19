/**
 * Bridge between the in-memory analysis cache and the library `analyses` store.
 */

import { ANALYSIS_ENGINE_VERSION, type AnalysisResult } from '@kaya/ai-engine';
import type {
  AnalysisInput,
  AnalysisModelId,
  LibraryItemId,
  LibraryStorage,
} from '@kaya/game-library';
import type { GameTree } from '@kaya/gametree';
import { analysisCacheKeyAt, reconstructAnalysisState, type BoardDimensions } from './gameCache';
import type { ModelQuantization } from '../services/modelStorage';
import type { SGFProperty } from '../types/game';
import { hashLibraryPositionKey } from './librarySgfPositionHash';
import { analysisFromKayaData, toKayaAnalysisData } from './sgfAnalysis';

/**
 * Stable analyses-store / KA `mid` id for a network + precision.
 * Matches the on-disk ONNX filename shape.
 */
function analysisModelId(
  name: string,
  quantization?: ModelQuantization | string | null
): AnalysisModelId {
  if (quantization) {
    return `${name}.${quantization}.onnx`;
  }
  return name.toLowerCase().endsWith('.onnx') ? name : `${name}.onnx`;
}

/**
 * Build an `AnalysisInput` from the live cache (storage stamps `fileId`).
 * Always stamps `mid` / `modelId` with the session model.
 */
export async function analysisCacheToInput(
  modelId: AnalysisModelId,
  cache: Map<string, AnalysisResult>
): Promise<AnalysisInput> {
  const results: AnalysisInput['results'] = {};
  let engineVersion = ANALYSIS_ENGINE_VERSION;
  for (const [positionKey, result] of cache) {
    const data = toKayaAnalysisData(result);
    data.mid = modelId;
    if (result.engineVersion != null) {
      engineVersion = result.engineVersion;
    }
    results[await hashLibraryPositionKey(positionKey)] = data;
  }
  return {
    modelId,
    engineVersion,
    updatedAt: Date.now(),
    results,
  };
}

/**
 * Fill the live cache from the analyses store for `modelId` only (strict
 * match), walking the tree to match each node's position hash. Missing row →
 * nothing added. Returns how many positions were filled.
 *
 * `isStale`: the caller has moved on (model switch superseded, another file
 * opened). Checked after the last await, so a stale hydrate writes nothing.
 */
export async function hydrateAnalysisCacheForModel(
  storage: Pick<LibraryStorage, 'getAnalysis'>,
  fileId: LibraryItemId,
  modelId: AnalysisModelId,
  tree: GameTree<SGFProperty>,
  cache: Map<string, AnalysisResult>,
  dimensions: BoardDimensions,
  komi: number,
  isStale?: () => boolean
): Promise<number> {
  const record = await storage.getAnalysis(fileId, modelId);
  if (!record || Object.keys(record.results).length === 0) return 0;
  if (isStale?.()) return 0;

  const found = new Map<string, AnalysisResult>();
  for (const node of tree.listNodes()) {
    const key = analysisCacheKeyAt(tree, node.id, dimensions, komi);
    const row = record.results[await hashLibraryPositionKey(key)];
    if (!row) continue;
    const state = reconstructAnalysisState(tree, node.id, dimensions);
    found.set(key, analysisFromKayaData(row, state.nextToPlay));
  }
  if (isStale?.()) return 0;
  for (const [key, analysis] of found) cache.set(key, analysis);
  return found.size;
}

/** Copy every analysis row from one file id onto another. */
export async function copyAnalysesForFile(
  storage: Pick<LibraryStorage, 'getAnalyses' | 'putAnalyses'>,
  fromFileId: LibraryItemId,
  toFileId: LibraryItemId
): Promise<void> {
  const rows = await storage.getAnalyses(fromFileId);
  if (rows.length === 0) return;
  const updatedAt = Date.now();
  await storage.putAnalyses(
    rows.map(row => ({
      ...row,
      fileId: toFileId,
      updatedAt,
    }))
  );
}

/** `null` when no network name is available — never invent a store key. */
export function resolveAnalysisModelId(options: {
  name?: string | null;
  quantization?: ModelQuantization | string | null;
}): AnalysisModelId | null {
  if (!options.name) return null;
  return analysisModelId(options.name, options.quantization);
}

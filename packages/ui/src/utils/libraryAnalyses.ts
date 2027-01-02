/**
 * Bridge between the in-memory analysis cache and the library `analyses` store.
 */

import { ANALYSIS_ENGINE_VERSION, type AnalysisResult } from '@kaya/ai-engine';
import type {
  AnalysisInput,
  AnalysisModelId,
  AnalysisRecord,
  LibraryItemId,
  LibraryStorage,
} from '@kaya/game-library';
import type { GameTree } from '@kaya/gametree';
import { analysisCacheKeyAt, reconstructAnalysisState, type BoardDimensions } from './gameCache';
import type { ModelQuantization } from '../services/modelStorage';
import { canonicalId, lookupIds, predefinedModelId } from '../services/modelIds';
import type { SGFProperty } from '../types/game';
import { hashLibraryPositionKey } from './librarySgfPositionHash';
import { analysisFromKayaData, toKayaAnalysisData } from './sgfAnalysis';

/**
 * Legacy analyses-store / KA `mid` for a network + precision.
 * Predefined metadata uses the same string as the storage id; user uploads used
 * this filename shape, then `{displayName}-{hash12}`, before the id became
 * the file hash.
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
 * Fill the live cache from the analyses store for `modelId` (and any alias
 * keys), walking the tree to match each node's position hash. Missing rows
 * add nothing. When several keys have a row, the first id wins on a shared
 * position. Returns how many positions were filled.
 *
 * `isStale`: the caller has moved on (model switch superseded, another file
 * opened). Checked after the last await, so a stale hydrate writes nothing.
 */
export async function hydrateAnalysisCacheForModel(
  storage: Pick<LibraryStorage, 'getAnalysis'>,
  fileId: LibraryItemId,
  modelId: AnalysisModelId | readonly AnalysisModelId[],
  tree: GameTree<SGFProperty>,
  cache: Map<string, AnalysisResult>,
  dimensions: BoardDimensions,
  komi: number,
  isStale?: () => boolean
): Promise<number> {
  const keys = typeof modelId === 'string' ? [modelId] : [...modelId];
  const records: AnalysisRecord[] = [];
  for (const key of keys) {
    const record = await storage.getAnalysis(fileId, key);
    if (record && Object.keys(record.results).length > 0) records.push(record);
  }
  if (records.length === 0) return 0;
  if (isStale?.()) return 0;

  const found = new Map<string, AnalysisResult>();
  // Later keys are aliases: apply them first so the canonical id wins.
  for (const record of records.reverse()) {
    for (const node of tree.listNodes()) {
      const key = analysisCacheKeyAt(tree, node.id, dimensions, komi);
      const row = record.results[await hashLibraryPositionKey(key)];
      if (!row) continue;
      const state = reconstructAnalysisState(tree, node.id, dimensions);
      found.set(key, analysisFromKayaData(row, state.nextToPlay));
    }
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
function resolveAnalysisModelId(options: {
  name?: string | null;
  quantization?: ModelQuantization | string | null;
}): AnalysisModelId | null {
  if (!options.name) return null;
  return analysisModelId(options.name, options.quantization);
}

/**
 * Analyses-store keys for the selected library model: the canonical storage
 * id, then predefined aliases, a previous user-upload `{displayName}-{hash12}`
 * key, and the pre-id `name.quant.onnx` filename mid.
 */
export function analysisModelLookupIds(model: {
  id: string;
  name?: string | null;
  quantization?: ModelQuantization | string | null;
  hash?: string | null;
  displayName?: string | null;
  isUserModel?: boolean;
}): AnalysisModelId[] {
  const ids: AnalysisModelId[] = [];
  const add = (id: AnalysisModelId | null | undefined) => {
    if (id && !ids.includes(id)) ids.push(id);
  };
  // Storage lookup ids first (canonical, then library / IndexedDB aliases).
  // The filename mid is analysis-only: it is not a storage key.
  for (const id of lookupIds(model)) add(id);
  add(resolveAnalysisModelId({ name: model.name, quantization: model.quantization }));
  return ids;
}

/**
 * Legacy analysis keys that a save may drop. A predefined id is never dropped:
 * uploading the predefined ONNX as a custom model used to share that `mid`.
 */
export function legacyAnalysisModelIds(model: {
  id: string;
  name?: string | null;
  quantization?: ModelQuantization | string | null;
  hash?: string | null;
  displayName?: string | null;
  isUserModel?: boolean;
}): AnalysisModelId[] {
  const current = canonicalId(model);
  const predefinedIds = new Set(
    (['fp32', 'fp16', 'uint8'] as const).map(quantization => predefinedModelId(quantization))
  );
  return analysisModelLookupIds(model).filter(id => id !== current && !predefinedIds.has(id));
}

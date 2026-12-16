/**
 * UI bridge: SGF `KA` ↔ library `analyses` (multi-value / multi-model).
 * Storage stays plain `getSgf` / `getAnalyses`; export/import call these helpers.
 *
 * Legacy `KA` still in `contents` is the open-time source until a save (or
 * import) splits it into plain text + `analyses` — no batch migration.
 */

import type {
  AnalysisInput,
  AnalysisModelId,
  AnalysisRecord,
  KayaAnalysisData,
  LibraryItemId,
  LibraryStorage,
} from '@kaya/game-library';
import { firstGameText, replaceFirstGame, stringify, type SGFNodeData } from '@kaya/sgf';
import { KAYA_ANALYSIS_PROPERTY, stripKaFromNode } from './sgfAnalysis';
import { mapSgfNodePositions } from './librarySgfPositionHash';

/** Parser already SGF-unescaped `node.data` values; only JSON.parse here. */
function parseKaJson(raw: string): KayaAnalysisData | null {
  try {
    return JSON.parse(raw) as KayaAnalysisData;
  } catch {
    return null;
  }
}

/** Explicit `mid` only — unlabeled legacy KA is not an analyses-store key. */
function modelIdOf(data: KayaAnalysisData): AnalysisModelId | null {
  return data.mid && data.mid.length > 0 ? data.mid : null;
}

/**
 * Cheap check for embedded analysis in the open game (first tree only —
 * later games in a collection are not edited / migrated).
 */
export function sgfContainsKa(sgf: string): boolean {
  return /\bKA\[/.test(firstGameText(sgf));
}

/**
 * Embed every analyses row into the SGF as multi-value `KA` (one value per
 * model that has a result at that position). `mid` is set on each JSON.
 * Only the first game tree is rewritten; later games in a collection stay
 * byte-identical via `replaceFirstGame`.
 */
export async function embedAnalysesIntoSgf(
  sgf: string,
  records: readonly AnalysisRecord[]
): Promise<string> {
  if (records.length === 0) return sgf;
  const { tree, positions } = await mapSgfNodePositions(sgf);

  for (const { node, positionHash } of positions) {
    const values: string[] = [];
    for (const record of records) {
      const hit = record.results[positionHash];
      if (!hit) continue;
      const data: KayaAnalysisData = {
        ...hit,
        mid: record.modelId,
      };
      // Raw JSON in node.data — stringify → escapeString handles SGF `\` / `]`.
      values.push(JSON.stringify(data));
    }
    const data: SGFNodeData = { ...node.data };
    delete data[KAYA_ANALYSIS_PROPERTY];
    if (values.length > 0) {
      data[KAYA_ANALYSIS_PROPERTY] = values;
    }
    (node as { data: SGFNodeData }).data = data;
  }

  return replaceFirstGame(sgf, stringify([tree.root as never]));
}

/**
 * Read every `KA` value with an explicit `mid` into analyses rows (grouped by
 * model), and return that tree stringified with `KA` dropped — including
 * unlabeled values, which are not store rows. One parse; strip is on the node
 * tree (same as `stripKaFromNode`), not a text regex. Collections keep games
 * after the first via `replaceFirstGame`. Cheap `sgfContainsKa` first — no KA
 * means skip parse (plain import path).
 */
export async function extractAnalysesFromSgf(
  fileId: LibraryItemId,
  sgf: string
): Promise<{ plain: string; records: AnalysisRecord[] }> {
  if (!sgfContainsKa(sgf)) {
    return { plain: sgf, records: [] };
  }

  const { tree, positions } = await mapSgfNodePositions(sgf);
  const byModel = new Map<
    AnalysisModelId,
    { engineVersion: number; results: Record<string, KayaAnalysisData> }
  >();
  let sawKa = false;

  for (const { node, positionHash } of positions) {
    const values = node.data[KAYA_ANALYSIS_PROPERTY];
    if (!values || values.length === 0) continue;
    sawKa = true;
    for (const raw of values) {
      const data = parseKaJson(raw);
      if (!data) continue;
      // No mid → skip (not a store key). Unlabeled KA still opens into the
      // live cache; save stamps a real mid.
      const modelId = modelIdOf(data);
      if (!modelId) continue;
      let bucket = byModel.get(modelId);
      if (!bucket) {
        bucket = { engineVersion: data.e ?? 1, results: {} };
        byModel.set(modelId, bucket);
      }
      if (data.e != null) bucket.engineVersion = data.e;
      bucket.results[positionHash] = data;
    }
  }

  const updatedAt = Date.now();
  const records: AnalysisRecord[] = [...byModel.entries()].map(([modelId, bucket]) => ({
    fileId,
    modelId,
    engineVersion: bucket.engineVersion,
    updatedAt,
    results: bucket.results,
  }));

  // No KA → keep the original text (avoid reformat). Otherwise strip only the
  // first game and splice it back so later games in a collection survive.
  const plain = sawKa ? replaceFirstGame(sgf, stringify([stripKaFromNode(tree.root)])) : sgf;

  return { plain, records };
}

export async function extractAnalysisInputsFromSgf(sgf: string): Promise<{
  plain: string;
  analyses: AnalysisInput[];
}> {
  const { plain, records } = await extractAnalysesFromSgf('', sgf);
  return {
    plain,
    analyses: records.map(({ fileId: _id, ...input }) => input),
  };
}

/**
 * Library export facade: plain `getSgf` + analyses embed when rows
 * exist. Download / ZIP / folder export all go through this — same as dumping
 * stored SGF on main (setting gated writes, not export).
 */
export async function getLibraryExportSgf(
  storage: Pick<LibraryStorage, 'getSgf' | 'getAnalyses'>,
  id: LibraryItemId
): Promise<string | null> {
  const sgf = await storage.getSgf(id);
  if (sgf == null) return sgf;
  const records = await storage.getAnalyses(id);
  if (records.length === 0) return sgf;
  try {
    return await embedAnalysesIntoSgf(sgf, records);
  } catch (err) {
    console.warn('[Library] Failed to embed analyses into SGF; exporting plain text:', err);
    return sgf;
  }
}

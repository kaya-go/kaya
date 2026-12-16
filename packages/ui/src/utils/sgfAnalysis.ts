import { ANALYSIS_ENGINE_VERSION, type AnalysisResult, type MoveSuggestion } from '@kaya/ai-engine';
import type { KayaAnalysisData } from '@kaya/game-library';
import type { SGFNodeData } from '@kaya/sgf';
import type { GameTree, GameTreeNode } from '@kaya/gametree';
import {
  analysisCacheKey,
  analysisCacheKeyAt,
  reconstructAnalysisState,
  type BoardDimensions,
} from './gameCache';
import type { SGFProperty } from '../types/game';

/**
 * Property key for Kaya Analysis
 */
export const KAYA_ANALYSIS_PROPERTY = 'KA';

/**
 * Simple quantization and base64-like encoding for ownership maps.
 * 64 chars allows mapping -1..1 to 0..63 steps (approx 0.03 resolution)
 */
const OWNERSHIP_CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz+$';

/**
 * Encode ownership float array to compressed string
 */
function encodeOwnership(ownership: number[]): string {
  let result = '';
  // Simple RLE could be added, but just compact string is already ~10x smaller than JSON array
  for (const val of ownership) {
    // Map -1..1 to 0..63
    // val + 1 -> 0..2
    // * 31.5 -> 0..63
    const quantized = Math.floor((Math.max(-1, Math.min(1, val)) + 1) * 31.5);
    result += OWNERSHIP_CHARS[quantized] || '0';
  }
  return result;
}

/**
 * Decode compressed string to ownership float array
 */
function decodeOwnership(encoded: string): number[] {
  const result: number[] = [];
  for (let i = 0; i < encoded.length; i++) {
    const char = encoded[i];
    const index = OWNERSHIP_CHARS.indexOf(char);
    if (index === -1) {
      result.push(0); // Default to neutral if invalid char
      continue;
    }
    // Map 0..63 back to -1..1
    // / 31.5 -> 0..2
    // - 1 -> -1..1
    const val = index / 31.5 - 1;
    result.push(val);
  }
  return result;
}

/** Short-key payload for SGF `KA` / library `analyses` (no JSON yet). */
export function toKayaAnalysisData(result: AnalysisResult): KayaAnalysisData {
  const data: KayaAnalysisData = {
    w: Number(result.winRate.toFixed(4)),
    s: Number(result.scoreLead.toFixed(2)),
    m: result.moveSuggestions.map(move => ({
      m: move.move,
      p: Number(move.probability.toFixed(4)),
      ...(move.winRate != null ? { w: Number(move.winRate.toFixed(4)) } : {}),
      ...(move.scoreLead != null ? { s: Number(move.scoreLead.toFixed(2)) } : {}),
      ...(move.visits != null ? { v: move.visits } : {}),
    })),
  };

  if (result.visits !== undefined) {
    data.v = result.visits;
  }

  if (result.ownership && result.ownership.length > 0) {
    data.o = encodeOwnership(result.ownership);
  }

  // Analysis read from an older file keeps its version: saving it again must
  // not pass its values for this engine's.
  data.e = result.engineVersion ?? ANALYSIS_ENGINE_VERSION;

  return data;
}

/**
 * Serialize AnalysisResult to compressed JSON string
 */
export function serializeAnalysis(result: AnalysisResult): string {
  return JSON.stringify(toKayaAnalysisData(result));
}

/** Rebuild an AnalysisResult from short-key data (KA JSON or analyses store). */
export function analysisFromKayaData(
  data: KayaAnalysisData,
  currentTurn: 'B' | 'W'
): AnalysisResult {
  const moveSuggestions: MoveSuggestion[] = data.m.map(m => ({
    move: m.m,
    probability: m.p,
    ...(m.w != null ? { winRate: m.w } : {}),
    ...(m.s != null ? { scoreLead: m.s } : {}),
    ...(m.v != null ? { visits: m.v } : {}),
  }));

  const result: AnalysisResult = {
    winRate: data.w,
    scoreLead: data.s,
    visits: data.v,
    currentTurn,
    moveSuggestions,
    // Shown, but answers a request only when this engine version wrote it.
    engineVersion: data.e ?? 1,
  };

  if (data.o) {
    result.ownership = decodeOwnership(data.o);
  }

  return result;
}

/**
 * Parse compressed JSON string to AnalysisResult
 */
export function parseAnalysis(json: string, currentTurn: 'B' | 'W'): AnalysisResult | null {
  try {
    return analysisFromKayaData(JSON.parse(json) as KayaAnalysisData, currentTurn);
  } catch (e) {
    console.warn('Failed to parse Kaya Analysis data:', e);
    return null;
  }
}

/**
 * Inject analysis data into an SGF node data object (mutates the object or returns new one)
 * Note: This modifies the data object directly.
 */
export function injectAnalysisToNodeData(data: SGFNodeData, analysis: AnalysisResult): SGFNodeData {
  const newData = { ...data };
  // Live cache is one model; multi-model library export uses getLibraryExportSgf.
  newData[KAYA_ANALYSIS_PROPERTY] = [serializeAnalysis(analysis)];
  return newData;
}

/**
 * Copy of the node (and descendants) with every `KA` dropped. Does not mutate
 * the live tree — library plain export / contents must stay game-only.
 */
export function stripKaFromNode<D extends SGFNodeData>(node: GameTreeNode<D>): GameTreeNode<D> {
  const data = { ...node.data };
  delete data[KAYA_ANALYSIS_PROPERTY];
  return {
    ...node,
    data,
    children: node.children.map(child => stripKaFromNode(child)),
  };
}

/**
 * Copy of the tree with each node's `KA` taken from the analysis cache, or
 * dropped when the cache holds nothing for its position, so stale analysis in
 * the tree is never written back.
 *
 * Every position comes from the position cache, as live and full-game analysis
 * build theirs: the key a result was stored under is the key it is looked up
 * by, whatever the board shape, the setup nodes or the side to play.
 */
export function injectAnalysisToTree(
  tree: GameTree<SGFProperty>,
  cache: Map<string, AnalysisResult>,
  dimensions: BoardDimensions,
  komi: number
): GameTreeNode<SGFProperty> {
  const inject = (node: GameTreeNode<SGFProperty>): GameTreeNode<SGFProperty> => {
    let data: SGFNodeData = { ...node.data };
    delete data[KAYA_ANALYSIS_PROPERTY];

    const analysis = cache.get(analysisCacheKeyAt(tree, node.id, dimensions, komi));
    if (analysis) data = injectAnalysisToNodeData(data, analysis);

    return { ...node, data, children: node.children.map(inject) };
  };
  return inject(tree.root);
}

/**
 * Pick one multi-value `KA` JSON for the live (one-model) cache.
 *
 * - `preferModelIds` set → only an explicit `mid` that matches; else null
 *   (never another model's mid; `answers()` is model-blind).
 * - omit prefer → unlabeled (`mid` null) if present, else the first value
 *   (paste / interchange SGF may only carry labeled `KA`).
 */
function pickKaJson(values: string[], preferModelIds?: readonly string[]): string | null {
  // `mid: null` = missing/empty field (legacy); never conflated with an
  // explicit mid string (any non-empty value is a real model id).
  const parsed: { json: string; mid: string | null }[] = [];
  for (const json of values) {
    try {
      // Values come from a parsed tree — already SGF-unescaped.
      const data = JSON.parse(json) as KayaAnalysisData;
      const mid = data.mid && data.mid.length > 0 ? data.mid : null;
      parsed.push({ json, mid });
    } catch {
      // Skip unreadable values; another may still parse.
    }
  }
  if (parsed.length === 0) return null;
  if (preferModelIds) {
    for (const id of preferModelIds) {
      const hit = parsed.find(p => p.mid === id);
      if (hit) return hit.json;
    }
    return null;
  }
  // Prefer unlabeled (progressive KA); else first value (e.g. export with mid).
  return parsed.find(p => p.mid === null)?.json ?? parsed[0].json;
}

/**
 * Read `KA` into the analysis cache under each node's position key (see
 * injectAnalysisToTree).
 *
 * Omit `preferModelIds` for progressive KA / paste: unlabeled if any, else
 * first value. Pass ids when a matching explicit mid is required. Returns fill
 * count.
 */
export function extractAnalysisFromTree(
  tree: GameTree<SGFProperty>,
  cache: Map<string, AnalysisResult>,
  dimensions: BoardDimensions,
  komi: number,
  preferModelIds?: readonly string[]
): number {
  let extractedCount = 0;

  for (const node of tree.listNodes()) {
    const values = node.data[KAYA_ANALYSIS_PROPERTY];
    if (!values || values.length === 0) continue;

    const json = pickKaJson(values, preferModelIds);
    if (!json) continue;

    const state = reconstructAnalysisState(tree, node.id, dimensions);
    const analysis = parseAnalysis(json, state.nextToPlay);
    if (!analysis) continue;
    cache.set(analysisCacheKey(state, komi), analysis);
    extractedCount++;
  }

  return extractedCount;
}

/**
 * Library KA ↔ analyses helpers must keep games after the first in a
 * collection, and progressive open/save relies on that.
 */

import { beforeEach, describe, test, expect } from 'bun:test';
import type { AnalysisResult } from '@kaya/ai-engine';
import type { AnalysisRecord } from '@kaya/game-library';
import { GameTree, type GameTreeNode } from '@kaya/gametree';
import { parseStrict, sgfNodeToGameTreeNode, stringify } from '@kaya/sgf';
import type { SGFProperty } from '../src/types/game';
import { analysisCacheKeyAt, clearAllCaches } from '../src/utils/gameCache';
import { analysisCacheToInput, hydrateAnalysisCacheForModel } from '../src/utils/libraryAnalyses';
import {
  embedAnalysesIntoSgf,
  extractAnalysesFromSgf,
  sgfContainsKa,
} from '../src/utils/librarySgfAnalyses';
import { mapSgfNodePositions } from '../src/utils/librarySgfPositionHash';
import { extractAnalysisFromTree, injectAnalysisToTree } from '../src/utils/sgfAnalysis';

const KA = (payload: object) => `KA[${JSON.stringify(payload).replace(/\]/g, '\\]')}]`;

const INFO = { boardSize: 9, komi: 6.5 };

const loadTree = (sgf: string) =>
  new GameTree<SGFProperty>({
    root: sgfNodeToGameTreeNode(parseStrict(sgf)[0]) as GameTreeNode<SGFProperty>,
  });

/** A live cache with a result for every position of the tree. */
function analysed(tree: GameTree<SGFProperty>) {
  const cache = new Map<string, AnalysisResult>();
  for (const node of tree.listNodes()) {
    cache.set(analysisCacheKeyAt(tree, node.id, INFO, 6.5), {
      winRate: 0.5,
      scoreLead: 1,
      visits: 10,
      currentTurn: 'B',
      moveSuggestions: [],
    });
  }
  return cache;
}

describe('sgfContainsKa', () => {
  test('detects embedded KA', () => {
    expect(sgfContainsKa('(;GM[1]SZ[9])')).toBe(false);
    expect(sgfContainsKa(`(;GM[1]SZ[9]${KA({ w: 0.5, s: 0, m: [] })})`)).toBe(true);
  });

  test('ignores KA in later games of a collection', () => {
    const rest = `(;GM[1]PB[Two];B[aa]${KA({ w: 0.9, s: 0, m: [] })})`;
    expect(sgfContainsKa(`(;GM[1]SZ[9]PB[One];B[ee])${rest}`)).toBe(false);
    expect(sgfContainsKa(`(;GM[1]SZ[9]PB[One];B[ee]${KA({ w: 0.5, s: 0, m: [] })})${rest}`)).toBe(
      true
    );
  });
});

describe('extractAnalysesFromSgf collections', () => {
  test('strips KA from the first game and keeps the rest of the blob', async () => {
    const rest = '(;GM[1]PB[Two];B[aa])';
    const stored = `(;GM[1]SZ[9]KM[7.5]PB[One];B[ee]${KA({ w: 0.6, s: 1, m: [], mid: 'a.onnx' })})${rest}`;
    const { plain, records } = await extractAnalysesFromSgf('f1', stored);

    expect(sgfContainsKa(plain)).toBe(false);
    expect(records).toHaveLength(1);
    expect(records[0].modelId).toBe('a.onnx');

    const games = parseStrict(plain);
    expect(games).toHaveLength(2);
    expect(games[0].data.PB?.[0]).toBe('One');
    expect(games[1].data.PB?.[0]).toBe('Two');
  });

  // No row can hold a value that names no model. Dropping it lost the analysis
  // of every SGF and ZIP written by v0.5.2 and earlier on import.
  test('unlabeled KA (no mid) stays in the text, untouched', async () => {
    const stored = `(;GM[1]SZ[9]KM[7.5];B[ee]${KA({ w: 0.6, s: 1, m: [] })})`;
    const { plain, records } = await extractAnalysesFromSgf('f1', stored);

    expect(plain).toBe(stored);
    expect(records).toHaveLength(0);
  });

  test('labeled values move to rows, unlabeled and unreadable ones stay', async () => {
    const stored = `(;GM[1]SZ[9]KM[7.5];B[ee]${KA({ w: 0.6, s: 1, m: [], mid: 'a.onnx' })};W[cc]${KA({ w: 0.4, s: -1, m: [] })};B[gg]KA[not json])`;
    const { plain, records } = await extractAnalysesFromSgf('f1', stored);

    expect(records.map(r => [r.modelId, Object.keys(r.results).length])).toEqual([['a.onnx', 1]]);
    const black = parseStrict(plain)[0].children[0];
    expect(black.data.KA).toBeUndefined();
    const white = black.children[0];
    expect(JSON.parse(white.data.KA![0]).w).toBe(0.4);
    expect(white.children[0].data.KA).toEqual(['not json']);
  });

  test('what the editor saves to disk keeps its analysis through an import', async () => {
    const tree = loadTree('(;GM[1]SZ[9]KM[6.5];B[ee];W[cc])');
    const cache = analysed(tree);
    const onDisk = stringify([injectAnalysisToTree(tree, cache, INFO, 6.5)]);

    const { plain } = await extractAnalysesFromSgf('f1', onDisk);

    const opened = new Map<string, AnalysisResult>();
    extractAnalysisFromTree(loadTree(plain), opened, INFO, 6.5);
    expect([...opened.keys()].sort()).toEqual([...cache.keys()].sort());
  });
});

describe('hydrateAnalysisCacheForModel', () => {
  beforeEach(clearAllCaches);

  async function storedRow() {
    const tree = loadTree('(;GM[1]SZ[9]KM[6.5];B[ee];W[cc])');
    const input = await analysisCacheToInput('a.onnx', analysed(tree));
    return { tree, storage: { getAnalysis: async () => ({ ...input, fileId: 'f1' }) } };
  }

  test('fills every stored position', async () => {
    const { tree, storage } = await storedRow();
    const cache = new Map<string, AnalysisResult>();
    expect(
      await hydrateAnalysisCacheForModel(storage, 'f1', 'a.onnx', tree, cache, INFO, 6.5)
    ).toBe(3);
    expect(cache.size).toBe(3);
  });

  test('fills from an alias row when the current model id has none', async () => {
    const tree = loadTree('(;GM[1]SZ[9]KM[6.5];B[ee];W[cc])');
    const input = await analysisCacheToInput('a.onnx', analysed(tree));
    const cache = new Map<string, AnalysisResult>();
    const storage = {
      getAnalysis: async (_fileId: string, modelId: string) =>
        modelId === 'a.onnx' ? { ...input, fileId: 'f1' } : null,
    };
    expect(
      await hydrateAnalysisCacheForModel(
        storage,
        'f1',
        ['net-a-abc', 'a.onnx'],
        tree,
        cache,
        INFO,
        6.5
      )
    ).toBe(3);
    expect(cache.size).toBe(3);
  });

  test('writes nothing when another game is opened while it hashes', async () => {
    const { tree, storage } = await storedRow();
    const cache = new Map<string, AnalysisResult>();
    let checks = 0;
    // Current when the row is read, superseded by the time it is matched.
    const isStale = () => ++checks > 1;
    expect(
      await hydrateAnalysisCacheForModel(storage, 'f1', 'a.onnx', tree, cache, INFO, 6.5, isStale)
    ).toBe(0);
    expect(cache.size).toBe(0);
  });
});

describe('embedAnalysesIntoSgf collections', () => {
  test('embeds into the first game only', async () => {
    const rest = '(;GM[1]PB[Two];B[aa])';
    const stored = `(;GM[1]SZ[9]KM[7.5]PB[One];B[ee])${rest}`;
    const { positions } = await mapSgfNodePositions(stored);
    const moveHash = positions.find(p => p.node.data.B)?.positionHash;
    expect(moveHash).toBeTruthy();

    const records: AnalysisRecord[] = [
      {
        fileId: 'f1',
        modelId: 'a.onnx',
        engineVersion: 2,
        updatedAt: 1,
        results: {
          [moveHash!]: { w: 0.55, s: 0.5, m: [], e: 2, mid: 'a.onnx' },
        },
      },
    ];

    const embedded = await embedAnalysesIntoSgf(stored, records);
    expect(sgfContainsKa(embedded)).toBe(true);
    const games = parseStrict(embedded);
    expect(games).toHaveLength(2);
    expect(games[0].data.PB?.[0]).toBe('One');
    expect(games[0].children[0].data.KA?.length).toBe(1);
    expect(games[1].data.PB?.[0]).toBe('Two');
    expect(games[1].children[0].data.KA).toBeUndefined();
  });

  test('keeps a KA the text still carries, unless a row is for its model', async () => {
    const stored = `(;GM[1]SZ[9]KM[7.5];B[ee]${KA({ w: 0.1, s: 0, m: [] })}[${JSON.stringify({ w: 0.2, s: 0, m: [], mid: 'a.onnx' }).replace(/\]/g, '\\]')}])`;
    const { positions } = await mapSgfNodePositions(stored);
    const hash = positions.find(p => p.node.data.B)!.positionHash;
    const embedded = await embedAnalysesIntoSgf(stored, [
      {
        fileId: 'f1',
        modelId: 'a.onnx',
        engineVersion: 2,
        updatedAt: 1,
        results: { [hash]: { w: 0.9, s: 0, m: [], mid: 'a.onnx' } },
      },
    ]);
    const values = parseStrict(embedded)[0].children[0].data.KA!.map(raw => JSON.parse(raw));
    expect(values.map(v => [v.mid ?? null, v.w])).toEqual([
      [null, 0.1],
      ['a.onnx', 0.9],
    ]);
  });
});

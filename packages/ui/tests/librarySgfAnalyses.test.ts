/**
 * Library KA ↔ analyses helpers must keep games after the first in a
 * collection, and progressive open/save relies on that.
 */

import { describe, test, expect } from 'bun:test';
import type { AnalysisRecord } from '@kaya/game-library';
import { parseStrict } from '@kaya/sgf';
import {
  embedAnalysesIntoSgf,
  extractAnalysesFromSgf,
  sgfContainsKa,
} from '../src/utils/librarySgfAnalyses';
import { mapSgfNodePositions } from '../src/utils/librarySgfPositionHash';

const KA = (payload: object) => `KA[${JSON.stringify(payload).replace(/\]/g, '\\]')}]`;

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

  test('unlabeled KA (no mid) is stripped but not stored under a fake model id', async () => {
    const stored = `(;GM[1]SZ[9]KM[7.5];B[ee]${KA({ w: 0.6, s: 1, m: [] })})`;
    const { plain, records } = await extractAnalysesFromSgf('f1', stored);

    expect(sgfContainsKa(plain)).toBe(false);
    expect(records).toHaveLength(0);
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
});

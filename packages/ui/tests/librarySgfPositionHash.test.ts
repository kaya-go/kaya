/**
 * Library position hashes must equal the key the open game stores, including
 * on a branched tree. A shared board between siblings would hash the second
 * variation on top of the first.
 */

import { describe, test, expect, beforeEach } from 'bun:test';
import { DEFAULT_KOMI } from '@kaya/ai-engine';
import { GameTree } from '@kaya/gametree';
import type { GameTreeNode } from '@kaya/gametree';
import { parse, sgfNodeToGameTreeNode } from '@kaya/sgf';
import type { SGFProperty } from '../src/types/game';
import { analysisCacheKeyAt, clearAllCaches, reconstructBoard } from '../src/utils/gameCache';
import { hashLibraryPositionKey, mapSgfNodePositions } from '../src/utils/librarySgfPositionHash';

type Node = GameTreeNode<SGFProperty>;

function treeOf(sgf: string): GameTree<SGFProperty> {
  const root = sgfNodeToGameTreeNode(parse(sgf)[0]) as Node;
  return new GameTree<SGFProperty>({ root });
}

function mainLine(tree: GameTree<SGFProperty>): Node[] {
  const nodes: Node[] = [tree.root];
  while (nodes[nodes.length - 1].children.length > 0) {
    nodes.push(nodes[nodes.length - 1].children[0]);
  }
  return nodes;
}

// Handicap, a pass, a comment node, and two variations. Rectangle so height is in the key.
const BRANCHED =
  '(;SZ[9:13]HA[2]AB[cc][gg]KM[0.5];W[aa]' + '(;B[bb];W[dd])' + '(;B[ii];W[];C[note]))';

beforeEach(clearAllCaches);

describe('library position hashes', () => {
  test('each node hashes the same key the open game stores', async () => {
    const { tree, komi, positions } = await mapSgfNodePositions(BRANCHED);
    expect(positions[0].nextToPlay).toBe('W');
    expect(komi).toBe(0.5);
    expect(positions.length).toBeGreaterThan(4);

    const dims = { boardSize: 9, boardHeight: 13 };
    for (const { node, positionHash } of positions) {
      const key = analysisCacheKeyAt(tree as unknown as GameTree<SGFProperty>, node.id, dims, komi);
      expect(positionHash).toBe(await hashLibraryPositionKey(key));
    }

    // A comment node is the same position as the pass it follows. The two
    // variations are not the same position.
    const pass = positions.find(p => p.node.data.W?.[0] === '');
    const note = positions.find(p => p.node.data.C);
    const left = positions.find(p => p.node.data.B?.[0] === 'bb');
    const right = positions.find(p => p.node.data.B?.[0] === 'ii');
    expect(pass).toBeDefined();
    expect(note?.positionHash).toBe(pass?.positionHash);
    expect(left?.positionHash).not.toBe(right?.positionHash);
  });

  test('a komi that cannot be read hashes as the open game reads it', async () => {
    const { tree, komi, positions } = await mapSgfNodePositions('(;SZ[9]KM[abc];B[ee])');
    expect(komi).toBe(DEFAULT_KOMI);
    const live = tree as unknown as GameTree<SGFProperty>;
    for (const { node, positionHash } of positions) {
      const key = analysisCacheKeyAt(live, node.id, { boardSize: 9 }, DEFAULT_KOMI);
      expect(positionHash).toBe(await hashLibraryPositionKey(key));
    }
  });

  test('hashing a library tree leaves the open game cache', async () => {
    const live = treeOf('(;SZ[9];B[ba];W[ca];B[ab];W[db];B[bc])');
    const id = mainLine(live)[4].id;
    const board = reconstructBoard(live, id, 9);

    await mapSgfNodePositions(BRANCHED);

    expect(reconstructBoard(live, id, 9)).toBe(board);
  });
});

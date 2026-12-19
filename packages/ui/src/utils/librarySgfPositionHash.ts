/**
 * Position hashes for matching SGF nodes to `analyses` rows.
 *
 * The walk is `updateAnalysisState` and the key is `analysisCacheKey`: the
 * same pair the open game uses, so a library row hits the position the queue
 * stores. This module does not call `reconstructPosition` or `mapAnalysisPath`.
 * Those bind the live game's position cache, and a library parse builds a
 * throwaway tree.
 */

import { DEFAULT_KOMI } from '@kaya/ai-engine';
import { GameTree } from '@kaya/gametree';
import type { GameTreeNode } from '@kaya/gametree';
import { extractGameInfo, parseBoardSize, parseTolerant, sgfNodeToGameTreeNode } from '@kaya/sgf';
import type { SGFNodeData } from '@kaya/sgf';
import { sha256Base64Url } from '../services/modelStorage';
import { createInitialAnalysisState, updateAnalysisState } from './aiAnalysis';
import type { AnalysisState } from './aiAnalysis';
import { analysisCacheKey } from './gameCache';

export async function hashLibraryPositionKey(positionKey: string): Promise<string> {
  const u8 = new TextEncoder().encode(positionKey);
  return sha256Base64Url(u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength));
}

/** Owned copy. `updateAnalysisState` mutates the board (`mutate: true`). */
function cloneWalkState(state: AnalysisState): AnalysisState {
  return {
    board: state.board.clone(),
    history: [...state.history],
    nextToPlay: state.nextToPlay,
  };
}

type PendingPosition = {
  node: GameTreeNode<SGFNodeData>;
  key: string;
  nextToPlay: AnalysisState['nextToPlay'];
};

/**
 * Preorder, one application per node. `depth` is the index `updateAnalysisState`
 * uses for the root handicap rule. The last child keeps this board; earlier
 * siblings get a clone so a variation cannot leak into the next one.
 */
function walkPositions(
  node: GameTreeNode<SGFNodeData>,
  state: AnalysisState,
  depth: number,
  komi: number,
  pending: PendingPosition[]
): void {
  const next = updateAnalysisState(state, node, depth);
  pending.push({
    node,
    key: analysisCacheKey(next, komi),
    nextToPlay: next.nextToPlay,
  });

  const { children } = node;
  for (let i = 0; i < children.length; i++) {
    const childState = i + 1 < children.length ? cloneWalkState(next) : next;
    walkPositions(children[i], childState, depth + 1, komi, pending);
  }
}

type LibraryNodePosition = {
  node: GameTreeNode<SGFNodeData>;
  positionHash: string;
  nextToPlay: AnalysisState['nextToPlay'];
};

/**
 * Parse SGF and yield each node with its analyses-store position hash.
 * Uses `parseTolerant` so library content that opens with defects still hashes.
 */
export async function mapSgfNodePositions(sgf: string): Promise<{
  tree: GameTree<SGFNodeData>;
  komi: number;
  positions: LibraryNodePosition[];
}> {
  const { nodes } = parseTolerant(sgf);
  if (nodes.length === 0) {
    throw new Error('SGF has no game tree');
  }
  const rootNode = sgfNodeToGameTreeNode<SGFNodeData>(nodes[0]);
  const tree = new GameTree<SGFNodeData>({ root: rootNode });
  const { boardSize, boardHeight } = parseBoardSize(tree.root.data.SZ?.[0]);
  // The komi the open game uses, or a KM it cannot read would hash differently.
  const komi = extractGameInfo(tree.root).komi ?? DEFAULT_KOMI;

  const pending: PendingPosition[] = [];
  walkPositions(tree.root, createInitialAnalysisState(boardSize, boardHeight), 0, komi, pending);

  const positions = await Promise.all(
    pending.map(async ({ node, key, nextToPlay }) => ({
      node,
      positionHash: await hashLibraryPositionKey(key),
      nextToPlay,
    }))
  );

  return { tree, komi, positions };
}

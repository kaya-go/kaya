/**
 * GameTreeContext - Global state for game tree management.
 * Logic split into hooks in ./hooks/game/ and sibling context files.
 */

import React, { createContext, useContext, useMemo } from 'react';

import {
  SGFProperty,
  GameInfo,
  GameInfoPatch,
  NewGameConfig,
  AISettings,
  AIModel,
  GameSettings,
  GameTreeContextValue,
} from '../types/game';

import { useGameTreeState } from '../hooks/game/useGameTreeState';
import { useBoardState } from '../hooks/game/useBoardState';
import { useGameNavigation } from '../hooks/game/useGameNavigation';
import { useGameModification } from '../hooks/game/useGameModification';
import { useEditMode } from '../hooks/game/useEditMode';
import { useScoring } from '../hooks/game/useScoring';
import { useAIAnalysis } from '../hooks/game/useAIAnalysis';
import { useAutoSave } from '../hooks/game/useAutoSave';
import { usePatternMatching } from '../hooks/game/usePatternMatching';
import { useGameSettings } from '../hooks/game/useGameSettings';
import { useGameInfoUpdate } from '../hooks/game/useGameInfoUpdate';
import { useGameTreeUndoRedo } from './useGameTreeUndoRedo';
import { useGameTreeSGFOperations } from './useGameTreeSGFOperations';
import { useGameTreeAliases } from './useGameTreeAliases';
import { DEFAULT_KOMI } from '@kaya/ai-engine';

// Re-export types for consumers
export type {
  NewGameConfig,
  AISettings,
  AIModel,
  SGFProperty,
  GameInfo,
  GameInfoPatch,
  GameTreeContextValue,
};

// Re-export optimized selectors for granular subscriptions
export {
  useGameTreeSelector,
  useGameTreeCore,
  useGameTreeNavigation,
  useGameTreeBoard,
  useGameTreeEdit,
  useGameTreeScore,
  useGameTreeAI,
  useGameTreeFile,
  useCurrentNodeId,
  useEditMode as useEditModeSelector,
  useScoreMode,
  useAnalysisMode,
} from './selectors';
import { GameTreeStoreContext, useGameTreeStore } from './selectors/gameTreeStore';

const GameTreeContext = createContext<GameTreeContextValue | null>(null);

export const useGameTree = () => {
  const context = useContext(GameTreeContext);
  if (!context) {
    throw new Error('useGameTree must be used within a GameTreeProvider');
  }
  return context;
};

export const GameTreeProvider: React.FC<{
  children: React.ReactNode;
  onAutoSaveDisabled?: () => void;
  /** The dead-stone estimate of scoring mode failed. */
  onScoreEstimateFailed?: () => void;
}> = ({ children, onAutoSaveDisabled, onScoreEstimateFailed }) => {
  // 1. Core Game Tree State
  const {
    gameTree,
    setGameTree,
    currentNodeId,
    setCurrentNodeId,
    gameId,
    rootId,
    gameInfo,
    loadSGFAsync: coreLoadSGFAsync,
    isLoadingSGF,
    loadingMessage,
    createNewGame: coreCreateNewGame,
    saveSGF: coreSaveSGF,
    filename,
    setFilename,
    isDirty: isTreeDirty,
    markClean: markTreeClean,
    isInitialized,
  } = useGameTreeState();

  // 1.5. Undo/Redo History
  const undoRedo = useGameTreeUndoRedo({ gameTree, currentNodeId, setGameTree, setCurrentNodeId });
  const { setGameTreeWithHistory, undo, redo, canUndo, canRedo, clearHistory } = undoRedo;

  // Game info edits and resignations are undo steps like moves.
  const updateGameInfo = useGameInfoUpdate({
    gameTree,
    rootId,
    setGameTree: setGameTreeWithHistory,
  });

  // 2. Edit Mode (must be before useBoardState to provide editMode flag)
  const {
    editMode,
    setEditMode,
    editPlayMode,
    setEditPlayMode,
    editTool,
    setEditTool,
    stoneToolColor,
    setStoneToolColor,
    toggleEditMode,
  } = useEditMode();

  // 3. Board State & Markers (needs editMode for setup stone markers)
  const { currentBoard, currentPlayer, currentNode, nextMoveNode, markerMap, moveNumber } =
    useBoardState({
      gameTree,
      currentNodeId,
      gameInfo,
      editMode,
    });

  // 4. Navigation
  const {
    navigate,
    navigateToMove,
    navigateForward,
    navigateBackward,
    navigateUp,
    navigateDown,
    navigateToStart,
    navigateToEnd,
    navigateToNextFork,
    navigateToPreviousFork,
    navigateToMainLine,
    goToPreviousSibling,
    goToNextSibling,
    goToSiblingIndex,
    siblingInfo,
    // Enhanced branch navigation
    branchInfo,
    switchBranch,
    switchToBranchIndex,
    canGoBack,
    canGoForward,
    variations,
    totalMovesInBranch,
  } = useGameNavigation({
    gameTree,
    currentNodeId,
    setCurrentNodeId,
    rootId,
  });

  // 5. Game Modification (Moves, Setup, etc.)
  const {
    makeMove,
    addSetupStone,
    addSetupPosition,
    addMarker,
    setNodeName,
    setNodeComment,
    deleteNode,
    deleteContinuation,
    cutNode,
    copyNode,
    pasteNode,
    flattenVariations,
    makeMainVariation,
    shiftVariation,
    copiedBranch,
    clearSetupStones,
    clearAllMarkersAndLabels,
    deleteOtherBranches,
  } = useGameModification({
    gameTree,
    setGameTree: setGameTreeWithHistory,
    currentNodeId,
    setCurrentNodeId,
    gameInfo,
    editMode,
    editTool,
    stoneToolColor,
    currentBoard,
  });

  // 6. Scoring
  const {
    scoreMode,
    setScoreMode,
    scoreData,
    deadStones,
    toggleDeadStone,
    autoScore,
    resetScore,
    territoryMap,
    isEstimating,
    estimationMode,
    toggleEstimationMode,
  } = useScoring({ currentBoard, gameInfo, onScoreEstimateFailed });

  // 7. AI Analysis
  const {
    analysisMode,
    setAnalysisMode,
    aiSettings,
    setAISettings,
    customAIModel,
    isModelLoaded,
    isAIConfigOpen,
    setAIConfigOpen,
    configInitialTab,
    setConfigInitialTab,
    analysisResult,
    setAnalysisResult,
    isAnalyzing,
    winRate,
    scoreLead,
    bestMove,
    engineState,
    showOwnership,
    toggleOwnership,
    showTopMoves,
    toggleTopMoves,
    showAnalysisBar,
    setShowAnalysisBar,
    toggleShowAnalysisBar,
    analysisCache,
    analysisCacheSize,
    analysisRevision,
    updateAnalysisCacheSize,
    modelLibrary,
    selectedModelId,
    setSelectedModelId,
    downloadModel,
    deleteModel,
    uploadModel,
  } = useAIAnalysis({ currentBoard, gameInfo, currentNode });

  // 8. Game Settings (non-AI)
  const { gameSettings, setGameSettings } = useGameSettings();

  // 9. Pattern Matching
  const { moveName, moveUrl, patternMatchingEnabled, setPatternMatchingEnabled } =
    usePatternMatching({ gameTree: gameTree!, currentNodeId, currentNode, gameInfo });

  // 9. SGF operations with analysis integration + dirty state
  const { saveSGF, loadSGFAsync, createNewGame, isDirty, setIsDirty, markAnalysisClean } =
    useGameTreeSGFOperations({
      gameTree,
      rootId,
      gameInfo,
      aiSettings,
      analysisCache,
      analysisCacheSize,
      updateAnalysisCacheSize,
      coreSaveSGF,
      coreLoadSGFAsync,
      coreCreateNewGame,
      isTreeDirty,
      markTreeClean,
      clearHistory,
      isInitialized,
    });

  // 10. Auto Save
  const { lastSaveTime, triggerAutoSave } = useAutoSave({
    gameTree,
    rootId,
    fileName: filename,
    currentNodeId,
    onAutoSaveDisabled,
    analysisCache,
    saveAnalysisToSgf: aiSettings.saveAnalysisToSgf,
    boardSize: gameInfo.boardSize ?? 19,
    boardHeight: gameInfo.boardHeight,
    komi: gameInfo.komi ?? DEFAULT_KOMI,
    analysisRevision, // Triggers auto-save when analysis results land
  });

  // 11. Derived callbacks (resign, single-step navigation, toggles, removers)
  const aliases = useGameTreeAliases({
    currentNode,
    updateGameInfo,
    navigateBackward,
    navigateForward,
    setScoreMode,
    setAnalysisMode,
    addMarker,
    addSetupStone,
    setPatternMatchingEnabled,
  });

  const value: GameTreeContextValue = useMemo(
    () => ({
      gameTree,
      currentNodeId,
      rootId,
      currentBoard,
      currentPlayer,
      currentNode,
      nextMoveNode,
      gameInfo,
      markerMap,
      customAIModel,
      isModelLoaded,
      aiSettings,
      setAISettings,
      isAIConfigOpen,
      setAIConfigOpen,
      configInitialTab,
      setConfigInitialTab,
      analysisCache,
      analysisCacheSize,
      analysisRevision,
      updateAnalysisCacheSize,
      gameSettings,
      setGameSettings,
      modelLibrary,
      selectedModelId,
      setSelectedModelId,
      downloadModel,
      deleteModel,
      uploadModel,
      moveNumber,
      totalMovesInBranch,
      variations,
      canGoBack,
      canGoForward,
      navigate,
      navigateToMove,
      navigateForward,
      navigateBackward,
      navigateUp,
      navigateDown,
      navigateToStart,
      navigateToEnd,
      navigateToNextFork,
      navigateToPreviousFork,
      navigateToMainLine,
      goToPreviousSibling,
      goToNextSibling,
      goToSiblingIndex,
      siblingInfo,
      branchInfo,
      switchBranch,
      switchToBranchIndex,
      makeMove,
      createNewGame,
      saveSGF,
      updateGameInfo,
      editMode,
      setEditMode,
      editTool,
      setEditTool,
      stoneToolColor,
      setStoneToolColor,
      addSetupStone,
      addSetupPosition,
      addMarker,
      setNodeName,
      setNodeComment,
      deleteNode,
      deleteContinuation,
      cutNode,
      copyNode,
      pasteNode,
      flattenVariations,
      makeMainVariation,
      shiftVariation,
      toggleEditMode,
      scoreMode,
      setScoreMode,
      scoreData,
      deadStones,
      toggleDeadStone,
      autoScore,
      resetScore,
      territoryMap,
      isEstimating,
      estimationMode,
      toggleEstimationMode,
      analysisMode,
      setAnalysisMode,
      analysisResult,
      setAnalysisResult,
      isAnalyzing,
      winRate,
      scoreLead,
      bestMove,
      engineState,
      showOwnership,
      toggleOwnership,
      showTopMoves,
      toggleTopMoves,
      showAnalysisBar,
      setShowAnalysisBar,
      toggleShowAnalysisBar,
      filename,
      setFilename,
      isDirty,
      setIsDirty,
      markAnalysisClean,
      // Backward-compatibility aliases
      gameId,
      setFileName: setFilename,
      goToNode: setCurrentNodeId,
      playMove: makeMove,
      ...aliases,
      goToStart: navigateToStart,
      goToEnd: navigateToEnd,
      scoringMode: scoreMode,
      autoEstimateDeadStones: autoScore,
      clearDeadStones: resetScore,
      updateComment: setNodeComment,
      editPlayMode,
      setEditPlayMode,
      copiedBranch,
      copyBranch: copyNode,
      pasteBranch: pasteNode,
      deleteBranch: deleteNode,
      clearAllMarkersAndLabels,
      clearSetupStones,
      loadSGFAsync,
      exportSGF: saveSGF,
      newGame: createNewGame,
      fileName: filename,
      isSaving: false,
      lastSaveTime,
      triggerAutoSave,
      isLoadingSGF,
      loadingMessage,
      toggleDeadStones: toggleDeadStone,
      placeStoneDirect: addSetupStone,
      undo,
      redo,
      canUndo,
      canRedo,
      setUnsavedCommentSource: undoRedo.setUnsavedCommentSource,
      deleteOtherBranches,
      moveName,
      moveUrl,
      patternMatchingEnabled,
      setPatternMatchingEnabled,
    }),
    // prettier-ignore
    [
      gameTree, currentNodeId, rootId, currentBoard, currentPlayer, currentNode, nextMoveNode, gameInfo, markerMap,
      customAIModel, isModelLoaded, aiSettings, isAIConfigOpen, configInitialTab, gameSettings, modelLibrary, selectedModelId,
      moveNumber, variations, canGoBack, canGoForward,
      navigate, navigateToMove, navigateForward, navigateBackward, navigateUp, navigateDown,
      navigateToStart, navigateToEnd, navigateToNextFork, navigateToPreviousFork, navigateToMainLine,
      goToPreviousSibling, goToNextSibling, goToSiblingIndex, siblingInfo,
      branchInfo, switchBranch, switchToBranchIndex,
      makeMove, createNewGame, saveSGF, updateGameInfo,
      editMode, editPlayMode, editTool, stoneToolColor, addSetupStone, addSetupPosition, clearSetupStones,
      clearAllMarkersAndLabels, addMarker, setNodeName, setNodeComment,
      deleteNode, cutNode, deleteContinuation, copyNode, pasteNode, flattenVariations, makeMainVariation, shiftVariation, toggleEditMode,
      copiedBranch, scoreMode, scoreData, deadStones, toggleDeadStone, autoScore, resetScore,
      isEstimating, estimationMode, toggleEstimationMode,
      analysisMode, analysisResult, isAnalyzing, winRate, scoreLead, bestMove, engineState,
      filename, isDirty, setIsDirty, markAnalysisClean, moveName, moveUrl, patternMatchingEnabled, setPatternMatchingEnabled,
      lastSaveTime, triggerAutoSave, undo, redo, canUndo, canRedo, undoRedo.setUnsavedCommentSource, deleteOtherBranches,
      // SGF loading progress: without these the loading overlay never updated, and the
      // "skip the cache clear right after a load" guard in AIAnalysisContext never fired,
      // which discarded analysis restored from a SGF KA property.
      isLoadingSGF, loadingMessage,
      // Analysis overlays: toggling ownership or top moves with the analysis bar already
      // open changes nothing else, so the toggles looked inert until the next navigation.
      showOwnership, toggleOwnership, showTopMoves, toggleTopMoves,
      showAnalysisBar, toggleShowAnalysisBar,
      analysisCache, analysisCacheSize, analysisRevision, updateAnalysisCacheSize,
      gameId, territoryMap, totalMovesInBranch, loadSGFAsync, aliases,
      downloadModel, deleteModel, uploadModel,
      // Setters are stable, but the array is exhaustive on purpose: this is what drifted.
      setCurrentNodeId, setFilename, setIsDirty, setAnalysisMode, setAnalysisResult,
      setAISettings, setAIConfigOpen, setConfigInitialTab,
      setShowAnalysisBar, setSelectedModelId, setGameSettings, setScoreMode,
      setEditMode, setEditPlayMode, setEditTool, setStoneToolColor,
    ]
  );

  const store = useGameTreeStore(value);

  return (
    <GameTreeStoreContext.Provider value={store}>
      <GameTreeContext.Provider value={value}>{children}</GameTreeContext.Provider>
    </GameTreeStoreContext.Provider>
  );
};

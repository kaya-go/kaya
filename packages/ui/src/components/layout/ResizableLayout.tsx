import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  LuLibrary,
  LuPanelRight,
  LuGitBranch,
  LuInfo,
  LuMessageSquare,
  LuChartLine,
} from 'react-icons/lu';
import { useLayoutMode, useOrientation } from '../../hooks/useMediaQuery';
import type { MobileTab } from './MobileTabBar';
import { useLayoutPanels } from './useLayoutPanels';
import { LayoutGroup, LayoutPanel, ResizeHandle } from './resizablePanels';
import { CollapsibleSectionHeader } from './CollapsibleSectionHeader';
import { ResizableLayoutMobile } from './ResizableLayoutMobile';
import './ResizableLayout.css';
import './ResizableLayoutMobile.css';

interface ResizableLayoutProps {
  libraryContent?: React.ReactNode;
  analysisGraphContent?: React.ReactNode;
  boardContent?: React.ReactNode;
  gameTreeContent?: React.ReactNode;
  gameInfoContent?: React.ReactNode;
  commentContent?: React.ReactNode;
  gameTreeHeaderActions?: React.ReactNode;
  gameInfoHeaderActions?: React.ReactNode;
  commentHeaderActions?: React.ReactNode;
  showLibrary?: boolean;
  showSidebar?: boolean;
  onToggleLibrary?: () => void;
  onToggleSidebar?: () => void;
  /** Controlled active tab for mobile */
  activeMobileTab?: MobileTab;
  /** Callback for mobile tab change */
  onMobileTabChange?: (tab: MobileTab) => void;
}

export const ResizableLayout: React.FC<ResizableLayoutProps> = ({
  libraryContent,
  analysisGraphContent,
  boardContent,
  gameTreeContent,
  gameInfoContent,
  commentContent,
  gameTreeHeaderActions,
  gameInfoHeaderActions,
  commentHeaderActions,
  showLibrary = false,
  showSidebar = true,
  onToggleLibrary,
  onToggleSidebar,
  activeMobileTab,
  onMobileTabChange,
}) => {
  const { t } = useTranslation();

  // Detect layout mode (mobile/tablet/desktop)
  const layoutMode = useLayoutMode();
  const orientation = useOrientation();
  // Treat tablet as mobile for layout purposes (use tabs instead of panels)
  const isMobile = layoutMode === 'mobile' || layoutMode === 'tablet';
  const isLandscape = orientation === 'landscape';

  // Mobile tab state (controlled or uncontrolled)
  const [internalActiveTab, setInternalActiveTab] = useState<MobileTab>('board');
  const activeTab = activeMobileTab ?? internalActiveTab;
  const handleTabChange = onMobileTabChange ?? setInternalActiveTab;

  // Panel visibility and sizing from extracted hook
  const {
    panelVisibility,
    leftPanelVisibility,
    togglePanel,
    toggleLeftPanel,
    visibleLeftPanelCount,
    getDefaultSize,
    getLeftPanelSize,
  } = useLayoutPanels();

  // =========================
  // Mobile Layout
  // =========================
  if (isMobile) {
    return (
      <ResizableLayoutMobile
        boardContent={boardContent}
        gameTreeContent={gameTreeContent}
        gameInfoContent={gameInfoContent}
        gameInfoHeaderActions={gameInfoHeaderActions}
        commentContent={commentContent}
        libraryContent={libraryContent}
        analysisGraphContent={analysisGraphContent}
        activeTab={activeTab}
        onTabChange={handleTabChange}
        isLandscape={isLandscape}
      />
    );
  }

  // =========================
  // Desktop/Tablet Layout
  // =========================
  const showLeftPanel = showLibrary && Boolean(libraryContent || analysisGraphContent);
  const mainPanelIds = [
    ...(showLeftPanel ? ['left-panel'] : []),
    'board-panel',
    ...(showSidebar ? ['sidebar-panel'] : []),
  ];
  const leftPanelIds = [
    ...(leftPanelVisibility.library && libraryContent ? ['library-section'] : []),
    ...(leftPanelVisibility.analysisGraph && analysisGraphContent
      ? ['analysis-graph-section']
      : []),
  ];
  const sidebarPanelIds = [
    ...(panelVisibility.gameTree ? ['game-tree-panel'] : []),
    ...(panelVisibility.gameInfo ? ['game-info-panel'] : []),
    ...(panelVisibility.comment ? ['comment-panel'] : []),
  ];

  return (
    <LayoutGroup
      orientation="horizontal"
      id="main-layout"
      storageId="kaya-main-layout"
      panelIds={mainPanelIds}
      className="panel-group"
    >
      {/* Left panel (Library + Analysis Graph) - always rendered when content exists */}
      {(libraryContent || analysisGraphContent) && (
        <>
          {showLibrary ? (
            <LayoutPanel
              id="left-panel"
              defaultSize="25%"
              minSize="10%"
              maxSize="50%"
              className="panel left-panel-container"
            >
              <LayoutGroup
                orientation="vertical"
                id="left-panel-group"
                storageId="kaya-left-panel-group"
                panelIds={leftPanelIds}
              >
                {/* Library Section */}
                {leftPanelVisibility.library && libraryContent ? (
                  <>
                    <LayoutPanel
                      id="library-section"
                      defaultSize={`${getLeftPanelSize(leftPanelVisibility.library)}%`}
                      minSize="15%"
                      className="panel library-section"
                    >
                      <div className="left-panel-section">
                        <CollapsibleSectionHeader
                          title={t('panels.library')}
                          icon={<LuLibrary size={14} />}
                          isVisible={leftPanelVisibility.library}
                          onToggle={() => toggleLeftPanel('library')}
                        />
                        <div className="left-panel-section-content">{libraryContent}</div>
                      </div>
                    </LayoutPanel>
                    {leftPanelVisibility.analysisGraph && analysisGraphContent && (
                      <ResizeHandle orientation="horizontal" />
                    )}
                  </>
                ) : libraryContent ? (
                  <div className="collapsed-section-bar">
                    <CollapsibleSectionHeader
                      title={t('panels.library')}
                      icon={<LuLibrary size={14} />}
                      isVisible={false}
                      onToggle={() => toggleLeftPanel('library')}
                    />
                  </div>
                ) : null}

                {/* Analysis Graph Section */}
                {leftPanelVisibility.analysisGraph && analysisGraphContent ? (
                  <LayoutPanel
                    id="analysis-graph-section"
                    defaultSize={visibleLeftPanelCount === 2 ? '40%' : '100%'}
                    minSize="15%"
                    className="panel analysis-graph-section"
                  >
                    <div className="left-panel-section">
                      <CollapsibleSectionHeader
                        title={t('panels.analysis')}
                        icon={<LuChartLine size={14} />}
                        isVisible={leftPanelVisibility.analysisGraph}
                        onToggle={() => toggleLeftPanel('analysisGraph')}
                      />
                      <div className="left-panel-section-content">{analysisGraphContent}</div>
                    </div>
                  </LayoutPanel>
                ) : analysisGraphContent ? (
                  <div className="collapsed-section-bar">
                    <CollapsibleSectionHeader
                      title={t('panels.analysis')}
                      icon={<LuChartLine size={14} />}
                      isVisible={false}
                      onToggle={() => toggleLeftPanel('analysisGraph')}
                    />
                  </div>
                ) : null}
              </LayoutGroup>
            </LayoutPanel>
          ) : (
            <div
              className="library-collapsed-indicator"
              onClick={onToggleLibrary}
              title={t('panels.showLibrary')}
            >
              <LuLibrary size={16} />
            </div>
          )}
          {showLibrary && <ResizeHandle orientation="vertical" />}
        </>
      )}

      {/* Main board area */}
      <LayoutPanel
        id="board-panel"
        defaultSize={showSidebar ? '75%' : '100%'}
        minSize="30%"
        className="panel board-panel"
      >
        {boardContent || <div className="placeholder">Board Placeholder</div>}
      </LayoutPanel>

      {showSidebar ? (
        <>
          {/* Vertical resize handle */}
          <ResizeHandle orientation="vertical" />

          {/* Sidebar with three vertical sections */}
          <LayoutPanel
            id="sidebar-panel"
            defaultSize="25%"
            minSize="20%"
            maxSize="50%"
            className="panel sidebar-panel"
          >
            <LayoutGroup
              orientation="vertical"
              id="sidebar-group"
              storageId="kaya-sidebar-group"
              panelIds={sidebarPanelIds}
            >
              {/* Game Tree Section */}
              {panelVisibility.gameTree ? (
                <>
                  <LayoutPanel
                    id="game-tree-panel"
                    defaultSize={`${getDefaultSize(panelVisibility.gameTree, 'gameTree')}%`}
                    minSize="10%"
                    className="panel game-tree-section"
                  >
                    <div className="sidebar-section">
                      <CollapsibleSectionHeader
                        title={t('panels.gameTree')}
                        icon={<LuGitBranch size={14} />}
                        isVisible={panelVisibility.gameTree}
                        onToggle={() => togglePanel('gameTree')}
                        headerActions={gameTreeHeaderActions}
                      />
                      <div className="sidebar-section-content">
                        {gameTreeContent || <div className="placeholder">Tree Placeholder</div>}
                      </div>
                    </div>
                  </LayoutPanel>
                  {(panelVisibility.gameInfo || panelVisibility.comment) && (
                    <ResizeHandle orientation="horizontal" />
                  )}
                </>
              ) : (
                <div className="collapsed-section-bar">
                  <CollapsibleSectionHeader
                    title={t('panels.gameTree')}
                    icon={<LuGitBranch size={14} />}
                    isVisible={false}
                    onToggle={() => togglePanel('gameTree')}
                  />
                </div>
              )}

              {/* Game Info Section */}
              {panelVisibility.gameInfo ? (
                <>
                  <LayoutPanel
                    id="game-info-panel"
                    defaultSize={`${getDefaultSize(panelVisibility.gameInfo, 'gameInfo')}%`}
                    minSize="10%"
                    className="panel game-info-section"
                  >
                    <div className="sidebar-section">
                      <CollapsibleSectionHeader
                        title={t('panels.gameInfo')}
                        icon={<LuInfo size={14} />}
                        isVisible={panelVisibility.gameInfo}
                        onToggle={() => togglePanel('gameInfo')}
                        headerActions={gameInfoHeaderActions}
                      />
                      <div className="sidebar-section-content">
                        {gameInfoContent || <div className="placeholder">Game Info</div>}
                      </div>
                    </div>
                  </LayoutPanel>
                  {panelVisibility.comment && <ResizeHandle orientation="horizontal" />}
                </>
              ) : (
                <div className="collapsed-section-bar">
                  <CollapsibleSectionHeader
                    title={t('panels.gameInfo')}
                    icon={<LuInfo size={14} />}
                    isVisible={false}
                    onToggle={() => togglePanel('gameInfo')}
                  />
                </div>
              )}

              {/* Comment Section */}
              {panelVisibility.comment ? (
                <LayoutPanel
                  id="comment-panel"
                  defaultSize={`${getDefaultSize(panelVisibility.comment, 'comment')}%`}
                  minSize="10%"
                  className="panel comments-section"
                >
                  <div className="sidebar-section">
                    <CollapsibleSectionHeader
                      title={t('panels.comment')}
                      icon={<LuMessageSquare size={14} />}
                      isVisible={panelVisibility.comment}
                      onToggle={() => togglePanel('comment')}
                      headerActions={commentHeaderActions}
                    />
                    <div className="sidebar-section-content">
                      {commentContent || <div className="placeholder">Comments</div>}
                    </div>
                  </div>
                </LayoutPanel>
              ) : (
                <div className="collapsed-section-bar">
                  <CollapsibleSectionHeader
                    title={t('panels.comment')}
                    icon={<LuMessageSquare size={14} />}
                    isVisible={false}
                    onToggle={() => togglePanel('comment')}
                  />
                </div>
              )}
            </LayoutGroup>
          </LayoutPanel>
        </>
      ) : (
        /* Collapsed sidebar indicator */
        <div
          className="sidebar-collapsed-indicator"
          onClick={onToggleSidebar}
          title={t('panels.showSidebar')}
        >
          <LuPanelRight size={16} />
        </div>
      )}
    </LayoutGroup>
  );
};

/**
 * Tree node renderer and drag preview for the library panel.
 *
 * react-arborist takes the row renderer as a *component type*, so a renderer
 * built inside a hook would get a new identity whenever the panel re-renders,
 * and React would unmount and remount every row. That destroys DOM state such
 * as the focused rename field. The renderer is therefore a module-level
 * component, and everything it needs from the panel travels through
 * LibraryTreeNodeContext.
 */

import React, { createContext, useContext, useMemo, useRef, useState } from 'react';
import { useDndContext } from '@dnd-kit/core';
import type { NodeRendererProps, DragPreviewProps } from 'react-arborist';
import { useTranslation } from 'react-i18next';
import { LuFolder, LuFile, LuChevronRight, LuFolderOpen } from 'react-icons/lu';
import { useLibrary } from '../../contexts/LibraryContext';
import { useGameTreeFile } from '../../contexts/selectors';
import type { LibraryItemMeta, LibraryItemId } from '@kaya/game-library';
import { formatFileSize } from '@kaya/game-library';
import { LibraryRenameInput } from './LibraryRenameInput';
import { useOpenLibraryFile } from './useOpenLibraryFile';

export interface TreeNode {
  id: string;
  name: string;
  children?: TreeNode[];
  data: LibraryItemMeta;
}

/**
 * Label beside the pointer during a drag.
 *
 * dnd-kit renders it in an overlay the size and place of the dragged row, which
 * then follows the pointer. The point where the row was grabbed is therefore
 * where the pointer stays inside that overlay. It is read once: the rect of the
 * row changes when the list scrolls, the overlay does not.
 */
export const DragPreview: React.FC<DragPreviewProps> = ({ dragIds }) => {
  const { t } = useTranslation();
  const { activatorEvent, activeNodeRect } = useDndContext();
  const [grab] = useState(() => grabPoint(activatorEvent, activeNodeRect));

  return (
    <div className="library-drag-preview" style={{ left: grab.x + 8, top: grab.y - 8 }}>
      📄{' '}
      {dragIds.length === 1
        ? t('library.movingItem')
        : t('library.movingItems', { count: dragIds.length })}
    </div>
  );
};

/** Where the row was pressed, from its top-left corner. */
function grabPoint(
  event: Event | null,
  rowRect: { left: number; top: number } | null
): { x: number; y: number } {
  if (!(event instanceof MouseEvent) || !rowRect) return { x: 0, y: 0 };
  return { x: event.clientX - rowRect.left, y: event.clientY - rowRect.top };
}

interface LibraryTreeNodeContextValue {
  handleContextMenu: (e: React.MouseEvent, item: LibraryItemMeta) => void;
  loadedFileAncestorIds: Set<LibraryItemId>;
  cutIds: Set<LibraryItemId>;
  /** Click bookkeeping is shared by every row: ranges and double-click detection. */
  lastClickedIdRef: React.RefObject<LibraryItemId | null>;
  lastClickTimeRef: React.RefObject<number>;
  lastClickIdRef: React.RefObject<string | null>;
}

const LibraryTreeNodeContext = createContext<LibraryTreeNodeContextValue | null>(null);

export interface LibraryTreeNodeProviderProps {
  handleContextMenu: (e: React.MouseEvent, item: LibraryItemMeta) => void;
  loadedFileAncestorIds: Set<LibraryItemId>;
  cutIds: Set<LibraryItemId>;
  children: React.ReactNode;
}

export function LibraryTreeNodeProvider({
  handleContextMenu,
  loadedFileAncestorIds,
  cutIds,
  children,
}: LibraryTreeNodeProviderProps) {
  const lastClickedIdRef = useRef<LibraryItemId | null>(null);
  const lastClickTimeRef = useRef<number>(0);
  const lastClickIdRef = useRef<string | null>(null);

  const value = useMemo<LibraryTreeNodeContextValue>(
    () => ({
      handleContextMenu,
      loadedFileAncestorIds,
      cutIds,
      lastClickedIdRef,
      lastClickTimeRef,
      lastClickIdRef,
    }),
    [handleContextMenu, loadedFileAncestorIds, cutIds]
  );

  return (
    <LibraryTreeNodeContext.Provider value={value}>{children}</LibraryTreeNodeContext.Provider>
  );
}

export function LibraryTreeNodeRenderer({ node, style, dragHandle }: NodeRendererProps<TreeNode>) {
  const context = useContext(LibraryTreeNodeContext);
  if (!context) {
    throw new Error('LibraryTreeNodeRenderer must be rendered inside a LibraryTreeNodeProvider');
  }

  const {
    handleContextMenu,
    loadedFileAncestorIds,
    cutIds,
    lastClickedIdRef,
    lastClickTimeRef,
    lastClickIdRef,
  } = context;

  const {
    selectedIds,
    loadedFileId,
    selectItem,
    selectRange,
    toggleItemSelection,
    toggleExpanded,
  } = useLibrary();
  const openFile = useOpenLibraryFile();
  const { isDirty } = useGameTreeFile();
  const { t } = useTranslation();

  const item = node.data.data;
  const isFolder = item.type === 'folder';
  const isSelected = selectedIds.has(item.id);
  const isExpanded = node.isOpen;
  const isRenaming = node.isEditing;
  const isDropTarget = node.willReceiveDrop;
  const isLoaded = loadedFileId === item.id;
  const hasLoadedDescendant = isFolder && !isExpanded && loadedFileAncestorIds.has(item.id);

  const handleClick = (e: React.MouseEvent) => {
    // The selection is ours: arborist's row would apply the click a second
    // time (Cmd toggles the row back off, Shift re-ranges from it) and write
    // that back through onSelect.
    e.stopPropagation();
    const now = Date.now();
    const isDoubleClick =
      lastClickIdRef.current === item.id && now - lastClickTimeRef.current < 400;

    lastClickTimeRef.current = now;
    lastClickIdRef.current = item.id;

    if (isDoubleClick && !e.shiftKey && !e.ctrlKey && !e.metaKey) {
      if (item.type === 'file') {
        openFile(item.id);
      } else {
        // Folders open from a double-click or the chevron. A single click only
        // selects, so a drag does not collapse the row under the pointer.
        toggleExpanded(item.id);
      }
      return;
    }

    if (e.shiftKey && lastClickedIdRef.current) {
      e.preventDefault();
      selectRange(lastClickedIdRef.current, item.id);
      return;
    }
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      toggleItemSelection(item.id);
      lastClickedIdRef.current = item.id;
      return;
    }
    selectItem(item.id);
    lastClickedIdRef.current = item.id;
    // Not on a modifier click: the tree selects what it focuses, which would
    // replace the group just built.
    node.focus();
  };

  return (
    <div
      ref={dragHandle}
      style={style}
      data-library-id={item.id}
      className={`library-tree-node ${isSelected ? 'selected' : ''} ${isDropTarget ? 'drop-target' : ''} ${isLoaded ? 'loaded' : ''} ${hasLoadedDescendant ? 'has-loaded' : ''} ${cutIds.has(item.id) ? 'cut' : ''}`}
      onClick={handleClick}
      onContextMenu={e => {
        // Shift-range starts from the row a right-click made the selection.
        // A right-click inside a group keeps that group's anchor.
        if (!selectedIds.has(item.id)) lastClickedIdRef.current = item.id;
        handleContextMenu(e, item);
      }}
    >
      {isFolder && (
        <span
          className={`library-tree-node-arrow ${isExpanded ? 'expanded' : ''}`}
          onClick={e => {
            e.stopPropagation();
            toggleExpanded(item.id);
          }}
        >
          <LuChevronRight size={14} />
        </span>
      )}
      <span className="library-tree-node-icon">
        {isFolder ? (
          isExpanded ? (
            <LuFolderOpen size={16} />
          ) : (
            <LuFolder size={16} />
          )
        ) : (
          <LuFile size={16} />
        )}
      </span>
      {isRenaming ? (
        <LibraryRenameInput
          initialValue={item.name}
          onCommit={value => {
            const trimmed = value.trim();
            if (trimmed) node.submit(trimmed);
            else node.reset();
          }}
          onCancel={() => node.reset()}
        />
      ) : (
        <span className="library-tree-node-name">
          {isLoaded && isDirty && (
            <span className="library-dirty-indicator" title={t('library.unsavedChangesIndicator')}>
              •
            </span>
          )}
          {item.name}
        </span>
      )}
      {item.type === 'file' && (
        <span className="library-tree-node-meta">{formatFileSize(item.size)}</span>
      )}
    </div>
  );
}

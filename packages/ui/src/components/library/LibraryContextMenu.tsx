/**
 * Context menu for library items - rendered as a portal.
 */

import React from 'react';
import { useTranslation } from 'react-i18next';
import {
  LuFolderPlus,
  LuDownload,
  LuTrash2,
  LuPencil,
  LuPlay,
  LuCopy,
  LuScissors,
  LuClipboardPaste,
} from 'react-icons/lu';
import { ROOT_FOLDER_ID, type LibraryItemMeta, type LibraryItemId } from '@kaya/game-library';
import { pasteParentId } from '../../utils/libraryClipboard';

interface ContextMenuState {
  x: number;
  y: number;
  item: LibraryItemMeta | null;
}

export interface LibraryContextMenuProps {
  contextMenu: ContextMenuState;
  selectedIds: Set<LibraryItemId>;
  onOpen: (item: LibraryItemMeta) => void;
  onNewFolder: (parentId: LibraryItemId) => void;
  onStartRename: (item: LibraryItemMeta) => void;
  onBatchDownload: (ids: LibraryItemId[]) => void;
  onBatchDelete: (ids: LibraryItemId[]) => void;
  onDelete: (item: LibraryItemMeta) => void;
  onDownloadFile: (id: LibraryItemId) => void;
  onDownloadFolder: (id: LibraryItemId) => void;
  onCopy: () => void;
  onCut: () => void;
  onPaste: (parentId: LibraryItemId) => void;
  canPaste: boolean;
  onClose: () => void;
}

export const LibraryContextMenu: React.FC<LibraryContextMenuProps> = ({
  contextMenu,
  selectedIds,
  onOpen,
  onNewFolder,
  onStartRename,
  onBatchDownload,
  onBatchDelete,
  onDelete,
  onDownloadFile,
  onDownloadFolder,
  onCopy,
  onCut,
  onPaste,
  canPaste,
  onClose,
}) => {
  const { t } = useTranslation();

  return (
    <div
      className="library-context-menu"
      style={{
        left: contextMenu.x,
        top: contextMenu.y,
      }}
      ref={el => {
        if (el) {
          const rect = el.getBoundingClientRect();
          const viewportWidth = window.innerWidth;
          const viewportHeight = window.innerHeight;

          let newLeft = contextMenu.x;
          let newTop = contextMenu.y;

          if (rect.right > viewportWidth) {
            newLeft = viewportWidth - rect.width - 8;
          }
          if (newLeft < 0) newLeft = 8;

          if (rect.bottom > viewportHeight) {
            newTop = viewportHeight - rect.height - 8;
          }
          if (newTop < 0) newTop = 8;

          if (newLeft !== contextMenu.x || newTop !== contextMenu.y) {
            el.style.left = `${newLeft}px`;
            el.style.top = `${newTop}px`;
          }
        }
      }}
      onClick={e => e.stopPropagation()}
    >
      {/* Empty space context menu */}
      {contextMenu.item === null ? (
        <>
          <div
            className="library-context-menu-item"
            onClick={() => {
              onNewFolder(ROOT_FOLDER_ID);
              onClose();
            }}
          >
            <span className="library-context-menu-item-icon">
              <LuFolderPlus size={14} />
            </span>
            {t('library.newFolder')}
          </div>
          <MenuCommand
            icon={<LuClipboardPaste size={14} />}
            label={t('library.paste')}
            disabled={!canPaste}
            onClick={() => {
              onPaste(ROOT_FOLDER_ID);
              onClose();
            }}
          />
        </>
      ) : selectedIds.size > 1 ? (
        <>
          <div className="library-context-menu-header">
            {t('library.itemsSelected', { count: selectedIds.size })}
          </div>
          <ClipboardCommands
            canPaste={canPaste}
            onCopy={onCopy}
            onCut={onCut}
            onPaste={() => onPaste(pasteParentId(contextMenu.item))}
            onPasteToRoot={
              pasteParentId(contextMenu.item) === ROOT_FOLDER_ID
                ? undefined
                : () => onPaste(ROOT_FOLDER_ID)
            }
            onClose={onClose}
          />
          <div className="library-context-menu-separator" />
          <div
            className="library-context-menu-item"
            onClick={() => onBatchDownload([...selectedIds])}
          >
            <span className="library-context-menu-item-icon">
              <LuDownload size={14} />
            </span>
            {t('library.downloadItems', { count: selectedIds.size })}
          </div>
          <div className="library-context-menu-separator" />
          <div
            className="library-context-menu-item danger"
            onClick={() => onBatchDelete([...selectedIds])}
          >
            <span className="library-context-menu-item-icon">
              <LuTrash2 size={14} />
            </span>
            {t('library.deleteItems', { count: selectedIds.size })}
          </div>
        </>
      ) : (
        <>
          {(() => {
            const item = contextMenu.item!;
            return (
              <>
                {item.type === 'file' && (
                  <div className="library-context-menu-item" onClick={() => onOpen(item)}>
                    <span className="library-context-menu-item-icon">
                      <LuPlay size={14} />
                    </span>
                    {t('library.load')}
                  </div>
                )}
                {item.type === 'folder' && (
                  <div
                    className="library-context-menu-item"
                    onClick={() => {
                      onNewFolder(item.id);
                      onClose();
                    }}
                  >
                    <span className="library-context-menu-item-icon">
                      <LuFolderPlus size={14} />
                    </span>
                    {t('library.newFolder')}
                  </div>
                )}
                <div className="library-context-menu-item" onClick={() => onStartRename(item)}>
                  <span className="library-context-menu-item-icon">
                    <LuPencil size={14} />
                  </span>
                  {t('library.rename')}
                </div>
                <ClipboardCommands
                  canPaste={canPaste}
                  onCopy={onCopy}
                  onCut={onCut}
                  onPaste={() => onPaste(pasteParentId(item))}
                  onPasteToRoot={
                    pasteParentId(item) === ROOT_FOLDER_ID
                      ? undefined
                      : () => onPaste(ROOT_FOLDER_ID)
                  }
                  onClose={onClose}
                />
                <div
                  className="library-context-menu-item"
                  onClick={() => {
                    if (item.type === 'file') {
                      onDownloadFile(item.id);
                    } else {
                      onDownloadFolder(item.id);
                    }
                    onClose();
                  }}
                >
                  <span className="library-context-menu-item-icon">
                    <LuDownload size={14} />
                  </span>
                  {t('library.download')}
                </div>
                <div className="library-context-menu-separator" />
                <div className="library-context-menu-item danger" onClick={() => onDelete(item)}>
                  <span className="library-context-menu-item-icon">
                    <LuTrash2 size={14} />
                  </span>
                  {t('library.delete')}
                </div>
              </>
            );
          })()}
        </>
      )}
    </div>
  );
};

function MenuCommand({
  icon,
  label,
  disabled,
  onClick,
}: {
  icon: React.ReactNode;
  label: string;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <div
      className={`library-context-menu-item${disabled ? ' disabled' : ''}`}
      onClick={() => {
        if (disabled) return;
        onClick();
      }}
    >
      <span className="library-context-menu-item-icon">{icon}</span>
      {label}
    </div>
  );
}

/**
 * Cut, copy, and paste. Paste stays visible and does nothing until something
 * was cut or copied. Inside a folder, Paste to Root is the way out on touch
 * screens, where there is no drag and the root may show no empty space.
 */
function ClipboardCommands({
  canPaste,
  onCopy,
  onCut,
  onPaste,
  onPasteToRoot,
  onClose,
}: {
  canPaste: boolean;
  onCopy: () => void;
  onCut: () => void;
  onPaste: () => void;
  onPasteToRoot?: () => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const run = (action: () => void) => {
    action();
    onClose();
  };
  return (
    <>
      <MenuCommand
        icon={<LuScissors size={14} />}
        label={t('library.cut')}
        onClick={() => run(onCut)}
      />
      <MenuCommand
        icon={<LuCopy size={14} />}
        label={t('library.copy')}
        onClick={() => run(onCopy)}
      />
      <MenuCommand
        icon={<LuClipboardPaste size={14} />}
        label={t('library.paste')}
        disabled={!canPaste}
        onClick={() => run(onPaste)}
      />
      {onPasteToRoot && canPaste && (
        <MenuCommand
          icon={<LuClipboardPaste size={14} />}
          label={t('library.pasteToRoot')}
          onClick={() => run(onPasteToRoot)}
        />
      )}
    </>
  );
}

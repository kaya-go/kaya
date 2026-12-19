/**
 * The question asked before the game in the editor is replaced: save, discard
 * or stay. `LibraryProvider` renders the dialog with `dialog`.
 */

import { useCallback, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useToast } from '../components/ui/Toast';
import type { UnsavedChangesAction } from '../components/dialogs/UnsavedChangesDialog';

interface UseUnsavedChangesDialogParams {
  getIsDirty?: () => boolean;
  /** Whether the game belongs to a library file it can be saved to. */
  canSave: boolean;
  /** Save the game; resolves to false when nothing was written. */
  save: () => Promise<boolean>;
}

export function useUnsavedChangesDialog({
  getIsDirty,
  canSave,
  save,
}: UseUnsavedChangesDialogParams) {
  const { t } = useTranslation();
  const { showToast } = useToast();
  const [isOpen, setIsOpen] = useState(false);
  const [dialogCanSave, setDialogCanSave] = useState(false);
  const resolveRef = useRef<((action: UnsavedChangesAction) => void) | null>(null);

  const onAction = useCallback(
    async (action: UnsavedChangesAction) => {
      setIsOpen(false);

      // Save that did not write must not let the caller replace the game.
      let outcome = action;
      if (action === 'save') {
        const saved = await save().catch(err => {
          console.error('[Library] Save before leaving the game failed:', err);
          return false;
        });
        if (!saved) {
          outcome = 'cancel';
          showToast(t('toast.failedToSave'), 'error');
        }
      }

      resolveRef.current?.(outcome);
      resolveRef.current = null;
    },
    [save, showToast, t]
  );

  const checkUnsavedChanges = useCallback(async (): Promise<boolean> => {
    if (!getIsDirty || !getIsDirty()) {
      return true;
    }

    const action = await new Promise<UnsavedChangesAction>(resolve => {
      resolveRef.current = resolve;
      setDialogCanSave(canSave);
      setIsOpen(true);
    });
    return action !== 'cancel';
  }, [getIsDirty, canSave]);

  return { checkUnsavedChanges, dialog: { isOpen, canSave: dialogCanSave, onAction } };
}

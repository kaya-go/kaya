/**
 * The desktop layout's building blocks on react-resizable-panels v4.
 * Sizes are strings with a unit: a plain number is read as pixels.
 */

import React from 'react';
import { Group, Panel, Separator, useDefaultLayout } from 'react-resizable-panels';
import type { GroupProps, PanelProps } from 'react-resizable-panels';

/** Grab area of a handle: 5px around it with a mouse, 15px with a finger. */
const HIT_TARGET = {
  horizontal: { fine: 14, coarse: 34 }, // 4px wide handles
  vertical: { fine: 16, coarse: 36 }, // 6px tall handles
};

const PANEL_STYLE: React.CSSProperties = { overflow: 'hidden' };

/**
 * The library focuses a handle on pointer down, with `focusVisible: false`, and
 * only blurs it after a drag. After a plain click the arrow keys would move the
 * handle while navigating the game, and any press would take focus from a text
 * field. Ignore that one call; Tab and F6 still focus the handle.
 */
function keepFocusOnPointerDown(element: HTMLDivElement | null): void {
  if (!element) return;
  element.focus = (options?: FocusOptions) => {
    if (options && 'focusVisible' in options) return;
    HTMLElement.prototype.focus.call(element, options);
  };
}

interface LayoutGroupProps {
  id: string;
  orientation: 'horizontal' | 'vertical';
  /** localStorage key suffix for the sizes */
  storageId: string;
  /** Ids of the panels rendered now, in order: each combination keeps its own sizes */
  panelIds: string[];
  className?: GroupProps['className'];
  children: React.ReactNode;
}

export const LayoutGroup: React.FC<LayoutGroupProps> = ({
  orientation,
  storageId,
  panelIds,
  ...props
}) => {
  // Also reads the sizes that v3 saved under `autoSaveId={storageId}`
  const { defaultLayout, onLayoutChanged } = useDefaultLayout({
    id: storageId,
    panelIds,
    storage: localStorage,
  });

  return (
    <Group
      {...props}
      orientation={orientation}
      resizeTargetMinimumSize={HIT_TARGET[orientation]}
      defaultLayout={defaultLayout}
      onLayoutChanged={onLayoutChanged}
    />
  );
};

/** `className` goes to the panel's inner element, not to the flex item. */
export const LayoutPanel: React.FC<Omit<PanelProps, 'style'>> = props => (
  <Panel {...props} style={PANEL_STYLE} />
);

/** `orientation` is the handle's own: a vertical bar sits between side-by-side panels. */
export const ResizeHandle: React.FC<{ orientation: 'horizontal' | 'vertical' }> = ({
  orientation,
}) => (
  <Separator
    className={`resize-handle resize-handle-${orientation}`}
    elementRef={keepFocusOnPointerDown}
    disableDoubleClick
  />
);

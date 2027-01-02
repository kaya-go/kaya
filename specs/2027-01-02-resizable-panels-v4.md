---
date: 2027-01-02
status: shipped
scope: ui/layout
---

# Desktop layout on react-resizable-panels 4

## Context

Version 4 renames the components, reads a numeric size as pixels, puts a
panel's `className` on an inner element and replaces `autoSaveId` with a hook.
The layout had to keep the behaviour it had on version 3.

## Decision

[`resizablePanels.tsx`](../packages/ui/src/components/layout/resizablePanels.tsx)
is the only file that imports the library. Sizes are percentage strings.

- **Saved sizes carry over.** `useDefaultLayout` with the old `autoSaveId` as
  `id`, and the ids of the rendered panels, reads what version 3 wrote. Each
  combination of open sections keeps its own sizes, under new keys.
- **Pixel floors go on the panel element**, selected with
  `[data-panel]:has(> .game-tree-section)`: on the inner element they would
  overflow the panel instead of holding it.
- **A press never focuses a handle.** The library focuses it on pointer down
  and only blurs it after a drag, so a plain click left the arrow keys moving
  the handle while they navigated the game.
- **No reset on double click** (`disableDoubleClick`), new in version 4.
- **Same grab area** as version 3 through `resizeTargetMinimumSize`.

## Outcome

Panel rectangles match version 3 within 3px in the same browser: defaults,
every collapse combination, drags, min and max sizes, reloads. What differs:

- An arrow key on a handle reached with Tab moves it by 5% (was 10%).
- With Game Info collapsed and the two other sections open, a second drag zone
  appears: a 16px band centred on the top edge of the Comment panel, so it covers
  the bottom 8px of the collapsed bar. It has no handle (no highlight, none of
  the drag styles). A click there still reopens Game Info; a press that moves
  resizes. The library adds it whenever something other than a handle also sits
  between two panels, and has no option to turn it off.
- Sections follow the pointer exactly; before, the handles and collapsed bars
  made them lag by a few pixels over a long drag.

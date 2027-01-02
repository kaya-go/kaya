---
date: 2027-01-02
status: shipped
scope: ui/library
---

# Library tree: react-arborist 5 drags with the pointer

## Context

react-arborist 5 replaces react-dnd and its HTML5 backend with dnd-kit. A row is
no longer a native drag source: the tree follows `mousedown`, `mousemove` and
`mouseup` itself. The bump alone did not compile (`dndRootElement` is gone,
`DragPreviewProps` lost `mouse`), and a browser comparison with `main` showed
what else changes when a drag stops being the browser's business.

## Decision

Keep the tree as it was for the user, on the new library:

- **Preview.** dnd-kit renders it in an overlay the size and place of the dragged
  row, which then follows the pointer. `DragPreview` reads where the row was
  pressed from `useDndContext` and puts the label there, 8 px to the right. It
  lands on the same pixel as before.
- **Main mouse button only.** `useLibraryTreeSensors` replaces the default
  sensors. dnd-kit's `MouseSensor` also starts from the middle button and, on
  macOS, from a Ctrl+press that has just opened the menu: both moved files.
- **No touch drag.** The default `TouchSensor` drags after a finger rests 250 ms,
  so resting, then swiping, moved a row instead of scrolling. A long press is also
  how a touch screen opens the row's menu, where Cut and Paste are the way to move
  an item ([2026-11-24](2026-11-24-library-tree-owns-arrow-keys.md)).
- **Escape.** The browser kept the keyboard to itself during a native drag. Now
  the page gets Escape, and `useLibraryClipboard` would also put a cut back. It
  leaves Escape alone while `tree.dragNode` is set.

`react-dnd` and `react-dnd-html5-backend` are gone. `@dnd-kit/core` is a direct
dependency: a peer of react-arborist, and imported by the two files above.

Files dropped from the system never went through react-arborist. They are HTML5
drag events on the panel, and `handleDrop` still gets them.

## What differs

| Case                           | react-arborist 4                         | react-arborist 5                        |
| ------------------------------ | ---------------------------------------- | --------------------------------------- |
| Row carried over the board     | "Drop to load the game" overlay, wrongly | No overlay, the ghost stone may show    |
| Long list, drag to the edge    | Scrolls, then the drop is lost           | Scrolls about twice as fast, then drops |
| Typing an uppercase letter     | Finds nothing                            | Finds the item, as lowercase does       |
| Pointer outside of the library | Preview stays where it left the panel    | Preview goes behind the next panel      |

The lost drop: the list is virtualized, and react-dnd forgets a drag once its
source row is unmounted.

Backspace and Delete do nothing in either version: the tree has no `onDelete`.

A drop at the root is refused in both, between two root rows and below the last
one. `disableDrop` reads `parentNode.data.data`, which the tree's own root does not
have. Cut, then Paste to Root, is the way out of a folder.

## Tests

The e2e drag helper waited for two highlighted hovers in a row, because react-dnd
computed each hover from the point before
([2026-11-20](2026-11-20-library-drag-e2e-pending-hover.md)). react-arborist 5
measures the drop again at release, from the live pointer. Only the row under it
comes from the last React render, so the helper waits for the highlight once, then
releases. The library spec passed 190 of 190 in a loop of ten.

## Learnings

- A drag made of mouse events reaches the rest of the page: hover effects, key
  handlers, other mouse buttons. A native drag hid all of them.
- dnd-kit swallows the `click` that follows a drag, so a release does not select
  the row under it or play a stone.
- Playwright's Chromium emulates a native drag well enough to compare both
  versions with the same script. It does not show what a phone does with a long
  press: no `contextmenu` came, in either version.

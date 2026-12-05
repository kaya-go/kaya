---
date: 2026-11-24
status: shipped
scope: ui/library
---

# Library tree: one selection, a clipboard, its own keys

## One selection, one set of open folders

The library panel kept two copies of its selection and open folders: one in
`LibraryContext`, one inside react-arborist. They could disagree. The menu read
one copy while the tree painted the other, a drag moved arborist's selection,
and Shift-range walked folders the tree did not show as open.

`LibraryContext` now owns both sets, and `useLibraryTreeBinding` mirrors them
into arborist:

- Clicks push context → tree.
- Arrow keys and folder toggles push tree → context through `onSelect` /
  `onToggle`.
- An echo guard and set-identity checks stop the two writes from feeding each
  other.

A row click is handled by `LibraryTreeNode` alone. It stops the click before
arborist's own row handler, which would apply it a second time: Cmd would
toggle the row back off and Shift would re-range from it. A modifier click
does not focus the node either, because with `selectionFollowsFocus` focusing
selects that node alone.

## A library clipboard instead of Duplicate and Move to Root

Cut, copy and paste work from the menu, and from the keyboard while the tree
has focus. The clipboard is the library's own, not the system's, so Cmd+V
elsewhere still loads a game onto the board. Paste lands in the folder under
the pointer, beside a file, or at the root.

Paste replaces Duplicate (copy, then paste beside the source) and Move to Root
(cut, then paste at the root). On touch screens there is no drag, and the root
may show no empty space to paste into. So a row inside a folder also offers
**Paste to Root** while the clipboard holds something.

Two behaviours follow from this:

- A copy is of the library as it was before the paste. A folder pasted into
  itself or one of its subfolders would otherwise find its own copy among its
  children and copy it again, level after level, without end
  (`duplicateLibraryItems` skips what the paste wrote).
- The clipboard only holds items still in the library. A deleted source leaves
  nothing to paste, not a paste that fails every time.

## Keys stay in the tree

After the tree gained keyboard navigation, ArrowUp / ArrowDown (and Left /
Right, Home / End) moved the tree selection **and** drove board navigation
(`useBoardControlsKeyNav`). Those handlers listen on `window` (bubble), and
`shouldIgnoreShortcut` only skips typing and open dialogs.

`useLibraryTreeKeys` adds a bubble `onKeyDown` on `.library-tree`. After
react-arborist has handled the keys the board also uses (arrows, Home / End,
PageUp / PageDown, Space), it calls `stopPropagation` on them. Capture still
owns Enter, F2 and Cmd+C/X/V.

Extending `shouldIgnoreShortcut` with a "focus inside `.library-tree`" check
would also work, and would silence every guard consumer at once. Local
`stopPropagation` keeps the guard about typing and dialogs, and yields only
the keys the tree uses.

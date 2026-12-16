---
date: 2026-12-10
status: reference
scope: game-library, ui
---

# Library IndexedDB refactor

## 1. Context — three stores instead of one

`kaya-library` used a single IndexedDB store `items`: each file row held
metadata, full SGF text, and (when present) embedded `KA` analysis. That
forced every library refresh to load whole games into memory, kept analysis
tied to one unlabeled blob, and made analysis updates rewrite the entire
record.

The store is split into three, each with a clear job:

| Store      | Holds                             | Why it exists                                                                                                                                      |
| ---------- | --------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `meta`     | Name, size, parent, timestamps, … | Meta-only work (list tree, rename, move, unique-name checks) never loads SGF or analysis.                                                          |
| `contents` | `{ id, sgf }`                     | Game text is loaded only when opening or exporting.                                                                                                |
| `analyses` | Rows keyed by `(fileId, modelId)` | Several models can keep results for one file. After the live `analysisCache` changes, a save updates analysis rows without rewriting the SGF text. |

An `analyses` record (`AnalysisRecord`) is:

- `fileId`, `modelId` — compound key (`modelId` is typically
  `name.quantization.onnx`)
- `engineVersion`, `updatedAt`
- `results` — map of `positionHash` → short-key payload (`KayaAnalysisData`,
  same shape as SGF `KA` JSON: `w` / `s` / `v` / `m` / …). A save replaces
  this map for that model.

Root folder id also changes: `parentId: null` → empty string
(`ROOT_FOLDER_ID = ''`). IndexedDB does not index null keys; the sentinel
lets root listing and uniqueness use `index('parentId')` like any other
folder.

`aiSettings.saveAnalysisToSgf` is the same product switch as before: it
gates library **save → `analyses`** and **open / model-switch hydrate →
analysisCache** (and non-library SGF inject/extract). It does **not** gate
import or export. When the switch is off (or no model id yet),
`persistLibraryGame` does **not** strip embedded `KA` from the tree — there
is no `analyses` write, so stripping would destroy unmigrated analysis.

Multi-game SGF collections keep the same idea as before: only the first
game is opened and edited; `storedGameSave` / `replaceFirstGame` write that
game back and leave later games as stored text. KA split, migration, and
export embed also touch the first tree only (`firstGameText` /
`replaceFirstGame`); later games stay byte-identical (and may still hold
legacy `KA` in `contents`).

## 2. File I/O — how data moves after the split

Feature-level before/after call chains live in the PR description. Here is
the data-flow idea: SGF and analysis are no longer one blob; open stitches
them into the live tree/cache, save tears them apart again.

### Open

- **Before:** one `items` row (meta + SGF + optional `KA`) → parse →
  `gameTree`; extract `KA` into `analysisCache` during load.
- **After:** `getSgf` → `contents` → parse → `gameTree`. Library
  `loadSGFAsync` uses `extractEmbeddedKa: false`. Then
  `applyLibraryAnalysisOnOpen` fills `analysisCache`: if the first game in
  `contents` still embeds `KA`, use that; otherwise hydrate the current
  model from `analyses` (missing → empty).

Only the first game of a multi-game collection is opened. Checks and
rewrites that care about embedded `KA` use `firstGameText` /
`replaceFirstGame` so later games stay byte-identical.

### Update / save (`updateLoadedFile`, `saveCurrentGame`)

- **Before:** stringify with injected `KA` → write one `items` row.
- **After (persistence on + model id):** `persistLibraryGame` strips `KA`
  from the tree and builds an analysis payload from `analysisCache`, then
  `updateFile` / `createFile` writes plain → `contents` (+ meta) and
  analysis → `analyses`.
- **After (persistence off or no model id):** stringify the tree as-is
  (keep any embedded `KA`); do not write `analyses`.

### Create / import (`createFile`, ZIP import)

Incoming SGF is always split with `extractAnalysisInputsFromSgf`: plain →
`contents`, embedded `KA` with an explicit `mid` → `analyses`. Unlabeled
legacy `KA` (no `mid`) is stripped from `contents` but not stored under a
fake model id — it only reaches `analyses` after open → live cache → save
stamps the current model. Import does not touch the live `analysisCache`
(another game may be open).

### Export / download

`getLibraryExportSgf` loads plain `getSgf` + `getAnalyses` and embeds
analysis back as multi-value `KA` for interchange.

### Duplicate / delete / clear

- Duplicate: copy `contents`, then `copyAnalysesForFile` under the new id.
- Delete / clear: remove matching rows from all three stores so nothing is
  left orphaned.

## 3. Live `analysisCache` and model switch

The in-memory cache is one map shared with queue `AnalysisCache.answers`
(visits comparison). Mixing models in that map makes reuse wrong, so the
**live cache holds one model at a time**.

On model switch (`useSyncAnalysisCacheOnModelChange`):

1. Cancel in-flight work and clear the live map.
2. If persistence is on and the open file has a strict `analyses` row for
   the **new** model, hydrate it; otherwise leave the cache empty.
3. Mark analysis clean so hydrate is not treated as unsaved edits.

In-flight hydrate is keyed by a shared generation (`analysisHydrateGenRef`):
the hook bumps it on each real model switch; `openFile` / clear / save-as
bump it when the open file id changes. After the IndexedDB read (and before
writing the shared cache or `markAnalysisClean`), hydrate bails if the
generation moved on or `openedContentIdRef` no longer matches the file id
captured at switch start — so opening B mid-hydrate for A cannot seed B’s
cache with A’s positions.

Switch does **not** flush the previous model’s live cache to IndexedDB —
only an explicit save writes `analyses`. Open hydrate (section 2) follows
the same single-model rule. `null` → first real model key is model-library
ready, not a user switch (do not clear).

## 4. Migration

### v1 → v2 schema (sync, in `onupgradeneeded`)

Copy `items` → `meta` / `contents`, rewrite `null`/`undefined` parent →
`''`, install unique compound index `parentId_name` on `meta`, delete
`items`.

Unique names: `makeUniqueName` only picks a free name for an incoming
write; it does not audit existing rows. Before creating the unique index,
the upgrade renames collisions (oldest `createdAt` keeps the name) or
IndexedDB would abort with `ConstraintError`.

Upgrade must not `await` non-IDB work (parse, SHA-256 `positionHash`). So
v2 leaves SGF text as stored — including any embedded `KA` — and does
**not** build `analyses` rows in the upgrade callback.

### Progressive KA → `analyses`

No library-wide one-shot migrate (that raced hydrate and could truncate
collections). Split on normal I/O instead:

| Moment     | Behaviour                                                                                                                                                                                                                                                         |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Open**   | Leftover `KA` in first game → extract unlabeled into live cache. Plain `contents` → hydrate current-model `analyses` row.                                                                                                                                         |
| **Save**   | Persistence on + model id: write plain `contents` + `analyses`. If `contents` still had `KA`, expand every `mid` bucket into `analyses` (live cache overlays the current model), then plain. Persistence off / no model: keep embedded `KA`, no `analyses` write. |
| **Import** | Eager split on create (above).                                                                                                                                                                                                                                    |
| **Export** | Re-embed stored `analyses` as `KA` when rows exist.                                                                                                                                                                                                               |

Until a file is saved (or imported under the new code), `contents` may
still hold legacy `KA`; open prefers that text for the live cache, then
the next save finishes the split.

### Open hydrate must use the loaded tree, not context

`loadSGFAsync` resolves (and returns the new `GameTree`) before React
commits the provider re-render, so `useGameTreeSelector`'s `gameTree` is
still the previous game. Library `openFile` therefore passes the returned
tree into `applyLibraryAnalysisOnOpen`. That path only calls
`markAnalysisClean()` after extract/hydrate — never `setIsDirty(false)`,
which would re-point `cleanTreeRef` at the stale tree and show the orange
dirty dot on every legacy-`KA` open (the sync `fromKa` branch used to hit
this every time; the async store-hydrate path often escaped because IndexedDB
yielded long enough for a commit).

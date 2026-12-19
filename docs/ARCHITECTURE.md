# Architecture

High-level design of Kaya: what it is, the constraints it's built under,
and where the code lives.

For why specific decisions were made — and what was tried before they were
made — see [`specs/`](../specs/).

## What Kaya is

A desktop and web Go (Baduk/Weiqi) app with local AI analysis. One
TypeScript/React frontend serves both targets: a Tauri v2 native shell on
desktop, a PWA in the browser. KataGo runs locally — through ONNX Runtime
(native on desktop, WebGPU/WASM on web) — never against a remote service.

## Design objectives

- **Local-first.** Everything works offline once assets are downloaded.
  No cloud calls in the hot path. Game files, settings, and AI models live
  on disk (desktop) or in IndexedDB/localStorage (web). On web the app
  requests [persistent storage](../specs/2026-06-09-web-persistent-storage.md)
  at startup so the browser doesn't evict downloaded models and settings
  between sessions.
- **One frontend, two targets.** Web and desktop share a single React tree
  and component library. The differences are platform shims (file save,
  audio, AI engine), not parallel UIs.
- **Cross-platform without compromise.** Windows, macOS, Linux desktop +
  any modern browser. Mobile/tablet web is responsive, not a separate
  app — see [RESPONSIVE.md](RESPONSIVE.md).
- **Fast navigation in big games.** Joseki dictionaries with 60k+ nodes
  and 300-move pro games must respond in < 20 ms — see
  [PERFORMANCE.md](PERFORMANCE.md).
- **Static, predictable assets.** No symlinks, no runtime URL gymnastics,
  no surprise CSS injection — see [Assets](#assets) and
  [THEMES.md](THEMES.md).

## Stack

| Layer                     | Choice                                                             |
| ------------------------- | ------------------------------------------------------------------ |
| Runtime / package manager | Bun                                                                |
| UI framework              | React 19 + TypeScript 5                                            |
| Bundler                   | Rsbuild                                                            |
| Desktop shell             | Tauri v2 (Rust backend)                                            |
| Native AI inference       | `ort` (Rust ONNX Runtime)                                          |
| Web AI inference          | `onnxruntime-web` (WebGPU / WASM)                                  |
| AI model                  | KataGo via ONNX                                                    |
| Board recognition         | Moku AI (RT-DETR + corner head) + classic CV pipeline              |
| Go logic                  | TypeScript ports from [Sabaki](https://github.com/SabakiHQ/Sabaki) |

## Monorepo layout

```
kaya/
├── apps/
│   ├── desktop/         Tauri v2 — Rust backend + React frontend
│   └── web/             Pure React PWA
└── packages/
    ├── goboard/             Core Go logic (board, captures, ko, scoring)
    ├── sgf/                 SGF parse / stringify
    ├── gametree/            Immutable tree with structural sharing
    ├── shudan/              React board component (rendering)
    ├── boardmatcher/        Pattern matching, joseki/move naming
    ├── deadstones/          Dead-stone Monte Carlo (Rust → WASM)
    ├── ai-engine/           KataGo via ONNX Runtime + GTP protocol
    ├── board-recognition/   Photo → SGF (classic CV + Moku AI)
    ├── i18n/                react-i18next + 8 locales
    ├── themes/              Board theme system + 6 built-in themes
    ├── game-library/        IndexedDB library (`meta` + `contents` + `analyses`)
    ├── platform/            File save, clipboard, Tauri detection
    ├── gtp/                 GTP protocol (legacy, folded into ai-engine)
    └── ui/                  Shared React components, contexts, hooks
```

## Data flow

```
User input
   ↓
React component (in @kaya/ui or @kaya/shudan)
   ↓
GameTreeContext  ← single source of truth
   ↓
Core logic (@kaya/goboard, @kaya/gametree)
   ↓
File I/O (@kaya/sgf) | AI engine (@kaya/ai-engine)
   ↓
Tauri command (desktop) | IndexedDB / fetch (web)
```

## Key invariants

### 1. `GameTreeContext` is the single source of truth

Lives at [`packages/ui/src/contexts/GameTreeContext.tsx`](../packages/ui/src/contexts/GameTreeContext.tsx).
Owns game state, board reconstruction, SGF parsing, navigation. Consumers
read it through `useGameTreeSelector` and its domain hooks, which subscribe
to a stable store and re-render only when their slice changes (`useGameTree()`
returns the full value and re-renders on every change). The provider is thin — business
logic is broken into per-concern hooks (`useGameTreeState`,
`useBoardState`, `useGameNavigation`, `useGameModification`,
`useEditMode`, `useScoring`, `useAIAnalysis`, `useAutoSave`,
`useGameTreeUndoRedo`).

Selector callbacks keep one identity for good and call the latest version, so
an effect can't use one to detect a state change: select the state instead. For
a value only an event handler needs, `useGameTreeGetter()` reads it without
subscribing. See
[`specs/2026-11-01-game-tree-selector-store.md`](../specs/2026-11-01-game-tree-selector-store.md).

Calls through `useGameNavigation` compose without a render in between: it
moves its current-node ref with the state (`moveTo`), so `Home` then `End`
handled in one animation frame ends on the last move. Other writers of the
current node (a game-tree click, undo/redo, playing a stone, loading a file)
set the state directly, and the ref follows on the next render. See
[`specs/2026-11-20-navigation-composes-within-a-frame.md`](../specs/2026-11-20-navigation-composes-within-a-frame.md).

### 2. Board reconstruction goes through an LRU cache

Without the cache, jumping to move 300 in a long game requires replaying
all moves from scratch (50–200 ms). With the cache: < 5 ms. See
[PERFORMANCE.md](PERFORMANCE.md). Always call `clearAllCaches()` when a
new game is loaded.

### 3. AI engines are singletons, lifecycle-managed

Web: ONNX Runtime in a Web Worker. Desktop: native Rust ORT (CoreML on macOS,
DirectML on Windows, WebGPU through Vulkan on Linux x86_64, with
`libwebgpu_dawn.so` shipped in every Linux bundle). Lifecycle owned by [`AIEngineContext`](../packages/ui/src/contexts/AIEngineContext.tsx);
analysis state by [`AIAnalysisContext`](../packages/ui/src/contexts/AIAnalysisContext.tsx).

The default backend is **`auto`** — at provider mount time
[`probeEnvironment`](../packages/ai-engine/src/auto-config.ts) detects
Tauri / WebGPU / shader-f16 availability, and on desktop whether the native
build carries a GPU execution provider (Linux outside x86_64 does not), and
[`pickConfig`](../packages/ai-engine/src/auto-config.ts) returns a
backend chain plus a `reason` id (`AutoPickReason`). The status pill
([`AIStatusPill`](../packages/ui/src/components/ai/AIStatusPill.tsx))
shows it translated (`aiConfig.backendReason.<reason>`) when the preferred
backend came up, and the backend name otherwise. Manual overrides live behind the
**Advanced** disclosure in the AI settings modal — see
[`specs/2026-05-04-ai-analysis-mcts-first.md`](../specs/2026-05-04-ai-analysis-mcts-first.md).

Fallback chain — if a fast path fails, downgrade transparently:

- Web: WebGPU → WASM. Warm-up validation catches silent WebGPU failures;
  runtime try/catch catches thrown ones.
- Desktop: GPU → CPU.

Backends speak two vocabularies and they are not interchangeable: the
**runtime** label (`Engine.getRuntimeInfo().backend`, e.g. `webgpu-gc` for
WebGPU with graph capture) is descriptive, while the **settings** value
(`AISettings['backend']`, persisted to `localStorage`) is prescriptive. Every
crossing goes through
[`backendVocabulary.ts`](../packages/ui/src/contexts/ai/backendVocabulary.ts):
graph capture collapses onto `webgpu`, an unknown runtime label becomes `auto`,
and a chain entry outside `BackendId` makes `initOneBackend` throw instead of
quietly building a WASM session — see
[`specs/2026-09-22-webgpu-gc-backend-label.md`](../specs/2026-09-22-webgpu-gc-backend-label.md).

The engine is disposed when the AI feature is turned off, freeing model
memory.

### 4. AnalysisQueue is the single coordination point

Both live (per-position) and batch (full-game) analysis go through one
[`AnalysisQueue`](../packages/ai-engine/src/queue.ts) owned by
`AIEngineContext`. It serializes engine access (one in-flight call at a
time), implements priority lanes via `SubmitOptions` on `submit` /
`submitBatch` (live preempts batch transparently; new live also drops
in-flight live — lane and cancel tag are not part of the analysis
payload), centralizes cancellation (`cancel(id)` / `cancelTag('full-game')`),
and reads and writes a monotonic cache that's shared with
`GameTreeContext.analysisCache` so SGF `KA` persistence Just Works against
the same Map. The rule for that cache (what
answers a request, which result to keep) lives in
[`analysis-cache.ts`](../packages/ai-engine/src/analysis-cache.ts). The queue
never evicts from the shared Map: it is what a save writes, and its owner clears
it when a game is loaded or created. `KA` records the engine version that
computed it: analysis from another version is shown and saved back as it was,
but answers no request, so analysing its position again replaces it. Readers
of the Map watch `analysisRevision`, not its size, since a replacement keeps the
size.

Preemption reaches into the engine: `analyzeBatch` checks the abort signal
between inference chunks and throws an `AbortError` carrying the positions it
already finished, which the queue caches. So a live request cuts in front of a
full-game analysis without that analysis losing its progress. The desktop path
hands a whole batch to one native call, so there it can only abort before
dispatching, and the web worker cannot stop a batch at all: a preempted batch
that comes back complete is cached too. A cancelled one is not, wherever it
stopped: cancelling (Stop, Clear analysis, a model switch disposing the queue)
means the caller no longer wants the result, and may have just emptied the
cache, whose key does not name the model.

`useLiveAnalysis` and `useFullGameAnalysis` are thin submitters — they
no longer carry their own coordination state. They use independent
visit-count settings (`numVisits` and `fullGameNumVisits`): live
defaults to deeper search since it runs once per nav, full-game defaults
to a shallower 10 since it runs N times. Processed analysis (winrate,
score lead) prefers the engine's own `winRate` (MCTS W/N or value head)
over a tanh approximation from `scoreLead`.

### 5. MCTS lives close to the model

Desktop: full MCTS loop runs in native Rust (`onnx_analyze_mcts`
command), zero IPC overhead per playout. Web: MCTS runs in the Web Worker
that owns the ORT session, batching inference across playouts.

The two featurizers (`onnx-featurization.ts`, `onnx_engine/featurization.rs`)
fill the KataGo inputs of `fillRowV7` that Kaya knows: stones, liberties, the
ko, the last five moves and passes, the komi, and the komi parity wave
(global 18, `komi-parity.ts` / `komi_parity.rs`). They always describe area
scoring with simple ko, which is why global 18 is always set: KataGo sets it
under area scoring only. Not filled, on any board: ladders (planes 14–17), the
pass-alive area (planes 18/19), "a pass would end the game" (global 14) and
the komi clip. A change to one featurizer goes to the other, and the `real_`
tests in `onnx_engine/` check it against a real model. See
[`specs/2026-11-20-komi-parity-input.md`](../specs/2026-11-20-komi-parity-input.md).

A native search is aborted by request id: Rust issues the id
(`onnx_mcts_request_id`), and `onnx_abort_mcts(id)` raises a mark that only
grows, so an abort that reaches Rust before its search still counts. The
frontend never starts a search whose signal is already aborted. Progress
events carry the request id, and a search ignores any other. The global
engine lock recovers from a panic
(`lock_or_reset` drops the engine and the frontend builds a new one), and
inputs that could panic are refused before the lock. See
[`specs/2026-11-20-native-search-abort-and-lock.md`](../specs/2026-11-20-native-search-abort-and-lock.md).

The native ONNX engine keeps **one session per engine** with the model's
natural dynamic axes — see [`specs/2026-05-03-onnx-engine-single-session.md`](../specs/2026-05-03-onnx-engine-single-session.md).
WebGPU is unavailable in Tauri's webview on Mac/Linux — see
[`specs/2026-05-03-webgpu-unavailable-in-tauri-webview.md`](../specs/2026-05-03-webgpu-unavailable-in-tauri-webview.md).

Which execution provider a native session gets is **observed, not assumed**:
`configure_execution_providers` appends each candidate with ORT's
`error_on_failure()` and reports back the one that registered, so
`provider_name` is always concrete and the status pill cannot claim a GPU
that never loaded. A provider is only reachable if its `ort` cargo feature
is enabled — that is what the desktop builds currently ship:

| Platform | Provider | Cargo feature | Notes                                               |
| -------- | -------- | ------------- | --------------------------------------------------- |
| Windows  | DirectML | `directml` ✅ | GPU path; the pyke ORT build always includes it     |
| macOS    | CoreML   | `coreml` ✅   | 13x over the CPU EP at the MCTS batch size          |
| Linux    | —        | —             | CPU distribution; no GPU path on Linux desktop      |
| Android  | NNAPI    | `nnapi` ✅    | Nothing downloaded; `load-dynamic` supplies the .so |

Since `ort` 2.0.0-rc.13 an EP feature does a **second** job: for the desktop
targets it also picks which prebuilt ONNX Runtime binary `download-binaries`
fetches, matching the requested set against a table of published
distributions. A set nothing satisfies fails at **link** time, not at
`cargo check` time — which is all CI runs — so the features are declared per
target in `Cargo.toml` and each set is one a distribution actually carries.
That is also why CUDA and MIGraphX are gone from the code entirely rather
than sitting in the candidate chain: `cuda` would swap the download for the
multi-GB CUDA distribution, and no published Linux distribution carries
MIGraphX.

Every EP feature is declared on its platform's dependency line, never as a
Kaya cargo feature: a feature nobody passes is a provider nobody gets, and
the resulting CPU session is indistinguishable from a deliberate one. See
[`specs/2026-09-12-ep-cargo-features.md`](../specs/2026-09-12-ep-cargo-features.md)
for why a missing feature silently downgrades to CPU,
[`specs/2026-09-12-coreml-on-by-default-macos.md`](../specs/2026-09-12-coreml-on-by-default-macos.md)
for the macOS measurements and the first-load cost, and
[`specs/2026-09-12-ort-rc13-migration.md`](../specs/2026-09-12-ort-rc13-migration.md)
for the distribution tables, and
[`specs/2026-11-03-ort-rc15-migration.md`](../specs/2026-11-03-ort-rc15-migration.md)
for the current numbers and the traps a bump can hide from `cargo check`.

`apps/desktop/src-tauri/examples/ep_bench.rs` reproduces those numbers: it
mirrors `OnnxEngine::new` exactly and takes `--provider coreml|cpu`,
`--batch`, and `--cold` (wipes the compiled-model cache).

### 6. Native audio bypasses the webview on desktop

Desktop uses **rodio** (with the `lewton` Vorbis decoder feature) directly
instead of HTML `<audio>` — WebKitGTK + GStreamer is broken in AppImage
builds. Tauri commands: `audio_init`, `audio_play_sound`, `audio_check`.
Code in [`apps/desktop/src-tauri/src/audio.rs`](../apps/desktop/src-tauri/src/audio.rs).
Android stubs in `audio_stub.rs`.

### 7. Tauri v2 imports

```ts
import { invoke } from '@tauri-apps/api/core'; // ✅
// not @tauri-apps/api/tauri (that's v1)
```

Each plugin is a Rust crate and a JS package that call each other by command
name, and a minor release can rename commands (`tauri-plugin-dialog` 2.7 folded
`ask` into `message`). Keep every `@tauri-apps/plugin-*` and `@tauri-apps/api`
on the same major.minor as its crate; `apps/desktop/tests/tauriVersions.test.ts`
fails otherwise. See
[`specs/2026-09-23-updater-restart-prompt.md`](../specs/2026-09-23-updater-restart-prompt.md).

### 8. Keyboard shortcuts are centralized and customizable

[`packages/ui/src/hooks/useKeyboardShortcuts.ts`](../packages/ui/src/hooks/useKeyboardShortcuts.ts).
Add new IDs to the `ShortcutId` union and `DEFAULT_SHORTCUTS`, and add
`shortcuts.{id}` translations to every locale.

A shortcut waits while the user types in a text field or while a dialog or
menu is open (`shouldIgnoreShortcut` / `hasOpenOverlay`, fed by every overlay
through `useCloseOnBack`). Fullscreen is the one exception. Select All stays
inside a text field or a block marked `data-selectable-text`
(`useSelectAllScope`). The library tree stops arrow / Home / End propagation
on bubble so board nav (`useBoardControlsKeyNav`) does not also fire.

## Assets

Kaya **never** uses symlinks for assets. Symlinks break on Windows and
in GitHub Actions artifact uploads. We copy.

[`scripts/copy-assets.ts`](../scripts/copy-assets.ts) is a cross-platform
TypeScript script that runs automatically as part of `bun run dev`,
`bun run build`, and `bun run build:web`. It copies:

- Sounds (`public/sounds/*.ogg`) → `apps/{web,desktop}/public/assets/`
- onnxruntime-web's runtime files → `apps/{web,desktop}/public/wasm/<ort version>/`
  ([`scripts/ort-web.ts`](../scripts/ort-web.ts)). The folder is replaced on
  every run, and the step fails if the two ORT consumers resolve different
  versions. The engines ask for the folder of the ORT they bundle
  (`ort.env.versions.web`), so a new ORT never meets an old `.wasm` cached
  under the same URL.
- The Moku detection model, desktop only (`--with-model`) →
  `apps/desktop/public/models/`
- Web assets (`public/manifest.json`, icons) → `apps/web/public/`

The web app has a single service worker, a template at
[`apps/web/sw/sw.js`](../apps/web/sw/sw.js). Its two jobs:

- **Cross-origin isolation.** It adds COOP/COEP (`require-corp`) to every
  response it serves, because GitHub Pages cannot send them and ORT's
  multi-threaded WASM needs `SharedArrayBuffer`.
  [`apps/web/sw/register.js`](../apps/web/sw/register.js), inlined into
  `index.html` in production builds, registers it. It reloads a page that
  loaded without the headers once a worker can serve it: when the worker takes
  control, or at once when an active worker does not control the page (a hard
  reload). One guard covers both: a load that follows the script's own reload
  does not reload again. An isolated page never reloads.
- **Caching.** Every file of the build the app may ask for goes in a cache per
  build: about 10 MB, the list written into `sw.js` after the build
  ([`apps/web/sw/plugin.ts`](../apps/web/sw/plugin.ts)). An update caches it
  all at install. A first install caches the shell, and every navigation then
  caches what is missing, in the background. The ORT files go in a cache per
  ORT version.

The build fills in a build id, the ORT version and the file lists. Every build
therefore installs a new worker, which takes over at once (`skipWaiting`,
`claim`), and its activate step deletes the caches the previous build left.
Cache names carry the worker's scope (`kaya|/next/|ort|1.31.1`), because
kayago.app/ and kayago.app/next/ share one Cache Storage. A worker deletes
only its own caches, never `kaya-moku-models`. Tabs still running the
previous build load its files from the server: each deploy keeps that build's
`static/` and `wasm/` files for one more deploy
([`scripts/keep-previous-build.ts`](../scripts/keep-previous-build.ts), driven
by the `build-files.json` each build writes). See
[specs/2026-11-20-ort-wasm-versioned-path.md](../specs/2026-11-20-ort-wasm-versioned-path.md),
[specs/2026-11-20-single-service-worker.md](../specs/2026-11-20-single-service-worker.md)
and
[specs/2026-11-20-service-worker-updates.md](../specs/2026-11-20-service-worker-updates.md).

To add an asset: drop it in `public/` (or the owning package), update
`scripts/copy-assets.ts`, run `bun run copy-assets`. If you see "file
not found" in production, the copy step is the first place to look.

## Core types

```ts
type Sign = -1 | 0 | 1; // White, Empty, Black
type Vertex = [number, number]; // [x, y]
type SignMap = Sign[][]; // 2D board

// SGF properties are always arrays
const comment = node.data.C?.[0] ?? '';
const move = node.data.B?.[0] ?? node.data.W?.[0];
```

## Common pitfalls

- **`Sign` type safety** — always cast explicitly as `Sign`.
- **SGF properties are arrays** — `node.data.C?.[0]`, not `node.data.C`.
- **Workspace deps** — always `workspace:*` in `package.json`.
- **Cache invalidation** — `clearAllCaches()` on every game load.

### 9. `boardSize` is a width, and rectangular boards only go so far

SGF's `SZ` is either a number or `width:height`. `GameInfo.boardSize` is the
width; `GameInfo.boardHeight` is set **only** when the board is rectangular.
Board reconstruction honours both, so a `SZ[9:13]` game loads, displays and
plays correctly, and the LRU cache key includes the height.

Analysis sees the real board. The analysis helpers (`reconstructAnalysisState`,
`mapAnalysisPath`, `analysisCacheKeyAt`, `buildAnalysisRequest`) take the
game's dimensions and replay on that board, so a request's `signMap` is
`height` rows of `width` points. Its shape is how the engines learn the
dimensions: there is no width or height field for a layer to drop. The cache
key holds the board's rows, so a rectangle never shares a key with the square
that covers it, and square boards keep their keys (saved `KA` loads).

Inside the engines, `BoardShape` (`@kaya/ai-engine`, and
`onnx_engine/types.rs` natively) puts the board in the top-left corner of the
network's square input, whose side is the longer of width and height. Plane 0
marks the board's points and every plane is 0 past its edge, as KataGo's
`fillRowV7` does; the search plays on the board itself, and the policy is
ranked over its points and the pass only. A batch is one tensor, so its
positions share a board. The engines name moves on that square (GTP row =
side − y) and index ownership on it: decode results with `analysisBoardSize`
in `gameCache.ts`, the longer side, which for a square board is its size. Maps
drawn on the board (markers, heatmap, ownership, the keyboard cursor) have the
game's own height rows and width columns. See
[`specs/2026-11-20-analysis-real-board.md`](../specs/2026-11-20-analysis-real-board.md).

Still square: scoring and dead-stone estimation. If you add a code path that
builds a board from `GameInfo`, pass `boardHeight` through.

### 10. `gameControl` events have exactly one owner

`gamecontroller.js` exposes a single-slot event API — `gameControl.on('connect', fn)`
assigns `this.onConnect = fn`, so the last caller silently unregisters every
earlier one. Kaya has two consumers of those events:
[`GameControllerManager`](../packages/ui/src/components/gamepad/GameControllerManager.tsx)
(which pads exist, which are enabled) and
[`useGameController`](../packages/ui/src/useGameController.ts) (buttons, sticks).

[`gameControllerEvents.ts`](../packages/ui/src/gameControllerEvents.ts) owns the
slot: it registers one handler per event and fans it out. Subscribe through
`subscribeGamepadConnect` / `subscribeGamepadDisconnect` and never call
`gameControl.on` or `gameControl.off` anywhere else.

`useGameController`'s effect must also stay out of the render path: it owns
150 ms `setInterval`s for the analog sticks, so anything that re-runs it more
often than that stops the sticks from ever reporting. `onStateChange` and
`isControllerActive` are read through refs for that reason — its only
dependency is `enabled`.

### 11. Game Info edits go through `gameInfoToPropertyWrites`

The Game Info sidebar is the FF[4] game-info set plus Go's `HA`/`KM`; `SZ` is
not editable there. `TM` and `OT` are separate fields (`timeControl` /
`overtime`). Every edit becomes SGF writes through
[`gameInfoToPropertyWrites`](../packages/sgf/src/gameInfo.ts): `undefined`
leaves a property alone, `null` or `''` (and handicap `0`) deletes it, and a
write that matches the root's current value is dropped. That last rule
matters because any write to the root yields a new tree, and `isDirty`
compares tree identity — without it, clicking into a field and out again
marks the game unsaved.

A game whose SGF has no `KM` uses `DEFAULT_KOMI` (7.5, exported by
`@kaya/ai-engine`, the engines' own default) everywhere: analysis, scoring,
and the panel, which shows it in italics. Clearing Komi in the panel deletes
`KM`. New games always write `KM`, 0 included.

### 12. A file that fails to load costs nothing, and says so

`parse` in `@kaya/sgf` is lenient: prose becomes a node. Content that must be
a game goes through [`parseStrict`](../packages/sgf/src/validation.ts), which
throws `SgfValidationError`; the library (`validateSGF`) and the editor
(`loadSGFAsync`) both use it. `loadSGFAsync` parses and builds the tree before
it touches the current game, and runs its `onParsed` callback (analysis cache,
undo history) only then, so a refused file leaves the game, its analysis and
its history alone.

Failures surface as toasts built by
[`sgfLoadErrors.ts`](../packages/ui/src/utils/sgfLoadErrors.ts) from the
error's class and `ImportError.kind`, never from its message. Toasts render
from `ToastProvider`, not from a screen, so they show with the header hidden
and on the landing page. See
[`specs/2026-11-10-sgf-import-error-surface.md`](../specs/2026-11-10-sgf-import-error-surface.md).

`parseStrict` also refuses a value cut by the end of the input and content
after a variation; it accepts a missing final `)`, which older library files
may have.

Content already in the library is not refused for those two: v0.4.18 stored
and opened such files. [`parseTolerant`](../packages/sgf/src/validation.ts)
leaves them out instead (a cut value with its property, content after a
variation) and returns what it left out. A library open tries strict first
and falls back to it with an info toast
([`openStoredGame`](../packages/ui/src/utils/storedGame.ts)); duplication,
ZIP import and a save over the open library file check stored content with
`validation: 'tolerant'`. A new file (Open, drop, paste, a single `.sgf`
imported) stays strict. See
[`specs/2026-11-20-library-stored-content.md`](../specs/2026-11-20-library-stored-content.md).

### 13. Bytes are decoded once, properties written in one form once

The bytes of a file go through [`decodeSgf`](../packages/sgf/src/charset.ts),
never `file.text()`, `readTextFile` or JSZip's `'string'`: it reads valid
UTF-8 as UTF-8, otherwise the charset the file's `CA` names, and returns text
labelled `CA[UTF-8]`, every game of a collection included (`labelUtf8`).
Everything Kaya writes is UTF-8 and says so (`withUtf8Charset` on save and
copy).

The editor opens the first game of a file. A save over the open library file
puts the edited game in its place
([`replaceFirstGame`](../packages/sgf/src/collection.ts)) and keeps the other
games of a collection as they are stored.

The load conversion, [`sgfNodeToGameTreeNode`](../packages/sgf/src/load.ts),
writes point lists one point per value (`AB[aa:cc]` becomes nine values) and
an FF[3] pass `B[tt]` as `B[]` on boards up to 19x19. Readers after the load
(board replay, analysis, setup editing, markers) take one point per value and
an empty move as the only pass. See
[`specs/2026-11-20-sgf-loading-defects.md`](../specs/2026-11-20-sgf-loading-defects.md).

### 14. The desktop page runs under a Content-Security-Policy

`app.security.csp` in
[`tauri.conf.json`](../apps/desktop/src-tauri/tauri.conf.json) allows
scripts from the bundle plus WASM compilation, and connections to the bundle,
Tauri IPC, `online-go.com` and Google Analytics. A new remote host fetched
from the page needs a `connect-src` entry. Native downloads and anything over
IPC need none, and neither do workers, which get no policy. The desktop dev
server sends the same policy, so a missing source fails in `bun run dev`.
`apps/desktop/tests/csp.test.ts` refuses `'unsafe-eval'`, wildcards and a
dropped IPC source. See
[`specs/2026-11-20-desktop-csp.md`](../specs/2026-11-20-desktop-csp.md).

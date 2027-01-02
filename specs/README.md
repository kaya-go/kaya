# Specs

Timestamped, scoped notes about specific decisions and changes in Kaya.

`docs/` is a static snapshot of the project as it is today. `specs/` is the
evolution log: why something was built, what was tried, what was learned.

## Convention

- One file per topic, named `YYYY-MM-DD-kebab-name.md`. The date is when the
  decision/change happened (or the first commit that introduced it), not when
  the file was written.
- Front matter:
  ```yaml
  ---
  date: YYYY-MM-DD
  status: shipped | superseded | abandoned | reference
  scope: short tag (ai, mobile, ai/coreml, release, ...)
  ---
  ```
- Body sections: **Context**, **Decision**, **Learnings** (or **Outcome**),
  optional **Links**. Keep it tight — a spec is a record, not a tutorial.

When a spec is superseded by a later one, mark it `status: superseded` and
link forward to the replacement. Don't delete history.

## Index

| Date       | Title                                                                                                       | Status     |
| ---------- | ----------------------------------------------------------------------------------------------------------- | ---------- |
| 2025-12-13 | [Tauri auto-updater setup](2025-12-13-tauri-updater-setup.md)                                               | reference  |
| 2025-12-13 | [Mobile/tablet responsive rollout](2025-12-13-mobile-responsive-rollout.md)                                 | shipped    |
| 2026-01-02 | [Game performance report — rank+probability classifier](2026-01-02-game-performance-report.md)              | shipped    |
| 2026-02-24 | [AI inference benchmarks on AMD Ryzen 8060S](2026-02-24-ai-inference-benchmarks-amd.md)                     | reference  |
| 2026-02-28 | [WebGPU op decomposition + graph capture](2026-02-28-webgpu-op-decomposition.md)                            | shipped    |
| 2026-02-28 | [PyTorch sidecar for Linux GPU](2026-02-28-pytorch-sidecar-rocm.md)                                         | superseded |
| 2026-05-03 | [CoreML EP falls back to CPU on KataGo b28](2026-05-03-coreml-ep-falls-back-to-cpu.md)                      | superseded |
| 2026-05-03 | [WebGPU unavailable in Tauri webview on macOS/Linux](2026-05-03-webgpu-unavailable-in-tauri-webview.md)     | reference  |
| 2026-05-03 | [Native ONNX engine: single session, dynamic axes](2026-05-03-onnx-engine-single-session.md)                | shipped    |
| 2026-05-04 | [AI analysis: MCTS-first, painless setup, unified queue](2026-05-04-ai-analysis-mcts-first.md)              | shipped    |
| 2026-05-23 | [Linux: model download fix and glibc compatibility](2026-05-23-linux-model-download-and-glibc.md)           | shipped    |
| 2026-06-09 | [Skip the eager JS-heap model copy on the native desktop path](2026-06-09-lazy-model-buffer-native-path.md) | shipped    |
| 2026-06-09 | [Problem mode — open SGFs at the start instead of the solution](2026-06-09-problem-mode-open-position.md)   | shipped    |
| 2026-06-09 | [Request persistent storage on web](2026-06-09-web-persistent-storage.md)                                   | shipped    |
| 2026-08-02 | [ort pinned at 2.0.0-rc.12](2026-08-02-ort-rc13-pinned.md)                                                  | shipped    |
| 2026-09-12 | [Library tree: a stable row renderer](2026-09-12-stable-tree-row-renderer.md)                               | shipped    |
| 2026-09-12 | [Dependency-array drift in GameTreeContext and useAutoSave](2026-09-12-dependency-array-drift.md)           | shipped    |
| 2026-09-12 | [Library: name handling and write safety](2026-09-12-library-name-and-write-safety.md)                      | shipped    |
| 2026-09-12 | [Three hook-wiring bugs: stale guard, effect churn, layout thrash](2026-09-12-ui-hook-wiring-fixes.md)      | shipped    |
| 2026-09-12 | [One owner for the gamecontroller.js event slots](2026-09-12-gamepad-event-fan-out.md)                      | shipped    |
| 2026-09-12 | [Execution providers never registered: the missing cargo features](2026-09-12-ep-cargo-features.md)         | shipped    |
| 2026-09-12 | [Desktop model library reads the disk cache](2026-09-12-desktop-model-cache-source-of-truth.md)             | shipped    |
| 2026-09-12 | [ort 2.0.0-rc.13: EP features start picking the binary](2026-09-12-ort-rc13-migration.md)                   | shipped    |
| 2026-09-12 | [CoreML on by default on macOS: 4.2x, measured](2026-09-12-coreml-on-by-default-macos.md)                   | shipped    |
| 2026-09-12 | [Precision follows the backend, and the trade-off is size](2026-09-12-precision-follows-the-backend.md)     | shipped    |
| 2026-09-12 | [A release needs a sentence, not only a list of commits](2026-09-12-release-summary.md)                     | shipped    |
| 2026-09-12 | [The macOS in-app update failure path](2026-09-12-macos-updater-failure-path.md)                            | shipped    |
| 2026-09-12 | [A 429 shipped a .deb with a feature missing](2026-09-12-silent-asset-download-failure.md)                  | shipped    |
| 2026-09-22 | [Stop writing the runtime backend label into the setting](2026-09-22-webgpu-gc-backend-label.md)            | shipped    |
| 2026-09-22 | [Game Info round-trips the SGF game-info properties](2026-09-22-game-info-sgf-roundtrip.md)                 | shipped    |
| 2026-09-23 | [One default komi for a game without `KM`](2026-09-23-one-default-komi.md)                                  | shipped    |
| 2026-09-23 | [The update installed, and the dialog never said so](2026-09-23-updater-restart-prompt.md)                  | shipped    |
| 2026-09-24 | [Moku v4: board corners from a corner head](2026-09-24-moku-v4-corner-head.md)                              | shipped    |
| 2026-09-24 | [Mobile: tree edges, toasts, back gesture, AI status pill](2026-09-24-mobile-tree-toast-and-back.md)        | shipped    |
| 2026-09-24 | [Game tree branches: main line, context menu, no splicing](2026-09-24-gametree-branch-management.md)        | shipped    |
| 2026-09-24 | [Library drag e2e: release once the folder is highlighted](2026-09-24-library-drag-e2e-flake.md)            | superseded |
| 2026-11-01 | [GameTree selectors read an external store](2026-11-01-game-tree-selector-store.md)                         | shipped    |
| 2026-11-03 | [ort 2.0.0-rc.15: CoreML 3x faster, and four traps](2026-11-03-ort-rc15-migration.md)                       | shipped    |
| 2026-11-04 | [A failed session swap reruns the backend chain](2026-11-04-engine-lost-reruns-chain.md)                    | shipped    |
| 2026-11-05 | [One position cache, valid for one tree](2026-11-05-position-cache-tree-identity.md)                        | shipped    |
| 2026-11-06 | [Suggest move sends the whole position, and plays it only there](2026-11-06-suggest-move-position.md)       | shipped    |
| 2026-11-08 | [Unify UI currentPlayer with analysis nextToPlay](2026-11-08-unify-current-player-next-to-play.md)          | shipped    |
| 2026-11-09 | [The cache answers only if it explored the forced move](2026-11-09-cache-explored-move.md)                  | shipped    |
| 2026-11-10 | [SGF / ZIP load errors: capture and toast surface](2026-11-10-sgf-import-error-surface.md)                  | shipped    |
| 2026-11-20 | [Model library: one copy per file, explicit metadata](2026-11-20-model-library-content-dedup.md)            | shipped    |
| 2026-11-20 | [Analysis results keep their position](2026-11-20-analysis-result-position.md)                              | shipped    |
| 2026-11-20 | [MCTS evaluates the root once, and a leaf once per batch](2026-11-20-mcts-root-first.md)                    | shipped    |
| 2026-11-20 | [Native search: aborts kept, lock recovers](2026-11-20-native-search-abort-and-lock.md)                     | shipped    |
| 2026-11-20 | [SGF loading: what a file holds reaches the board](2026-11-20-sgf-loading-defects.md)                       | shipped    |
| 2026-11-20 | [Move probability is the prior; shared cache not evicted](2026-11-20-probability-prior-and-shared-cache.md) | shipped    |
| 2026-11-20 | [Library drag e2e: hold until the drop hover lands](2026-11-20-library-drag-e2e-pending-hover.md)           | superseded |
| 2026-11-20 | [ORT files under `wasm/<version>/`, and a service worker per build](2026-11-20-ort-wasm-versioned-path.md)  | shipped    |
| 2026-11-20 | [Library: a change made before the database opens is listed](2026-11-20-library-refresh-before-open.md)     | shipped    |
| 2026-11-20 | [One analysis board size, from the game's dimensions](2026-11-20-analysis-board-size.md)                    | shipped    |
| 2026-11-20 | [Desktop Content-Security-Policy](2026-11-20-desktop-csp.md)                                                | shipped    |
| 2026-11-20 | [One service worker: isolation headers and caching](2026-11-20-single-service-worker.md)                    | shipped    |
| 2026-11-20 | [Navigation calls compose within one frame](2026-11-20-navigation-composes-within-a-frame.md)               | shipped    |
| 2026-11-20 | [macOS: an Edit menu, so text fields copy and paste](2026-11-20-macos-edit-menu.md)                         | shipped    |
| 2026-11-20 | [Safari fires the paste event outside a text field](2026-11-20-safari-paste-event.md)                       | reference  |
| 2026-11-20 | [Remove the PyTorch sidecar backend](2026-11-20-remove-pytorch-backend.md)                                  | shipped    |
| 2026-11-20 | [The engine sees the real board](2026-11-20-analysis-real-board.md)                                         | shipped    |
| 2026-11-20 | [The network gets KataGo's komi parity input](2026-11-20-komi-parity-input.md)                              | shipped    |
| 2026-11-20 | [Service worker: hard reloads, updates and deploys](2026-11-20-service-worker-updates.md)                   | shipped    |
| 2026-11-20 | [Pre-release review: UI and desktop defects before 0.5.0](2026-11-20-prerelease-ui-review.md)               | shipped    |
| 2026-11-20 | [Stored library games open, copy, restore; saves keep a collection](2026-11-20-library-stored-content.md)   | shipped    |
| 2026-11-20 | [Stopping an analysis stops it, and leaves nothing behind](2026-11-20-analysis-stops-cleanly.md)            | shipped    |
| 2026-11-20 | [KA records the engine version, and older analysis is run again](2026-11-20-ka-engine-version.md)           | shipped    |
| 2026-11-20 | [Desktop audio clamps the buffer to the device's range](2026-11-20-audio-buffer-range.md)                   | shipped    |
| 2026-11-26 | [Submit options carry the scheduling lane](2026-11-26-submit-options-scheduling.md)                         | shipped    |
| 2026-11-24 | [Library tree: one selection, a clipboard, its own keys](2026-11-24-library-tree-owns-arrow-keys.md)        | shipped    |
| 2026-12-05 | [Linux desktop says it runs on the CPU, and what a Linux GPU would take](2026-12-05-linux-native-gpu.md)    | shipped    |
| 2026-12-05 | [Linux x86_64 reaches the GPU through WebGPU on Dawn](2026-12-05-linux-webgpu-ep.md)                        | shipped    |
| 2026-12-10 | [Library IndexedDB refactor](2026-12-10-library-db-refactor.md)                                             | reference  |
| 2027-01-02 | [Library tree: react-arborist 5 drags with the pointer](2027-01-02-library-tree-arborist-5.md)              | shipped    |
| 2027-01-02 | [Desktop layout on react-resizable-panels 4](2027-01-02-resizable-panels-v4.md)                             | shipped    |

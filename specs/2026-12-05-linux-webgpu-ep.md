---
date: 2026-12-05
status: shipped
scope: ai/desktop
---

# Linux x86_64 reaches the GPU through WebGPU on Dawn

## Context

Since the PyTorch sidecar went (specs/2026-11-20-remove-pytorch-backend.md),
the Linux desktop app has run analysis on the CPU only (#260,
specs/2026-12-05-linux-native-gpu.md). Of the ONNX Runtime distributions `ort`
publishes for x86_64 Linux, `webgpu` is the only one that needs nothing beyond
the GPU driver the user already has. It is ONNX Runtime's WebGPU EP on Dawn,
and Dawn drives NVIDIA, AMD and Intel GPUs through Vulkan.

## Decision

- **Cargo.toml**: Linux x86_64 takes `ort` with the `webgpu` feature, which
  downloads the `x86_64-unknown-linux-gnu+webgpu` distribution. Other Linux
  architectures keep the CPU one, because no `webgpu` build is published for
  them.
- **build.rs** sets a `kaya_webgpu` cfg for that target. Every WebGPU code path
  hangs off that cfg, so the cfg and the Cargo feature cannot drift apart.
- **Execution providers**: `auto` tries `webgpu`, then the CPU.
  - A machine without Vulkan fails registration or the warm-up, and lands on
    the CPU.
  - `webgpu` appears in `get_available_providers`. The probe
    (`detectNativeGpu`) therefore offers **Native - GPU** on Linux x86_64 again.
  - The memory pattern is off for WebGPU, as onnxruntime-web does.
- **Dawn is a shared library.**
  - `ort-sys` emits `rustc-link-lib=webgpu_dawn`, so the binary has a hard
    `NEEDED` on the 12 MB `libwebgpu_dawn.so`.
  - build.rs sets the rpath to `$ORIGIN:$ORIGIN/../lib/kaya`.
    - `$ORIGIN` covers `cargo` and `tauri dev`: `ort`'s `copy-dylibs` links
      the library into `target/<profile>/`.
    - `$ORIGIN/../lib/kaya` covers the .deb and .rpm, which install it to
      `/usr/lib/kaya` (`tauri.linux.conf.json`).
    - The AppImage collects it like any other dependency of the binary.
      quick-sharun runs `ldd` on a copy of the binary in the AppDir, where
      `$ORIGIN` no longer reaches `target/release`, so `_build-linux.yml`
      sets `LD_LIBRARY_PATH` to `target/release` for that step. Without it
      the bundler aborts with "libwebgpu_dawn.so => not found".
- **Precision**: `pickQuantization` gives `native-gpu` on Linux fp32. This is
  UNTESTED: fp16 needs the adapter's `shader-f16`, which the renderer cannot see
  for the native device.

## Measured

On macOS, with the `webgpu` feature switched on temporarily (Dawn on Metal,
M3 Max, b28c512 fp32), through `OnnxEngine` and `ep_bench`:

- **Output**: same as the CPU EP to about 1e-6 (policy, win rate, score lead,
  MCTS).
- **Speed**:

  | Batch | CPU EP           | WebGPU EP        |
  | ----- | ---------------- | ---------------- |
  | 1     | 7.4 positions/s  | 18.8 positions/s |
  | 16    | 11.7 positions/s | 58.0 positions/s |

  CoreML reaches 154 at batch 16 on that machine, so macOS keeps CoreML.

That is Metal, not Vulkan. It shows that the model runs on this EP, and runs
right. It says nothing yet about speed on a Linux GPU.

## What CI checks, and what it cannot

- `_build-linux.yml` → `check-appimage-closure.py` fails if a `NEEDED` is not
  bundled in the AppImage.
- `_verify-linux-packages.yml` runs `ldd` on the installed .deb and .rpm, and
  fails on "not found".
- `_verify-linux-appimage.yml` starts the AppImage on older distros.
- CI has no GPU. The Linux GPU path itself needs a person with the hardware,
  for example the #260 reporter testing a nightly build:
  `ep_bench --provider webgpu` gives the throughput for the `pickQuantization`
  cell.

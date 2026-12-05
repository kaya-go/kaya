---
date: 2026-12-05
status: shipped
scope: ai/desktop
---

# Linux desktop says it runs on the CPU, and what a Linux GPU would take

## Context

Issue #260: on the Linux AppImage, choosing **Native - GPU** (or **Auto**) ran
on the CPU with nothing to say why. The log showed only
`Execution provider: cpu`. WebGPU in the webview is no way out either: WebKitGTK
has none (specs/2026-05-03-webgpu-unavailable-in-tauri-webview.md).

The Linux build links ONNX Runtime's plain CPU distribution
(specs/2026-09-12-ep-cargo-features.md), and the PyTorch GPU sidecar is gone
(specs/2026-11-20-remove-pytorch-backend.md). So Linux has had no GPU path since
0.5.0. The app still behaved as if it had one:

- The backend selector offered **Native - GPU** as available on every desktop.
- `pickBackendChain` put `native-gpu` first on every desktop. On Linux
  `pickQuantization('native-gpu')` then fell into the branch meant for DirectML,
  so the model library recommended **fp16** for an engine that lands on the CPU
  EP. That breaks the rule that precision follows the backend
  (specs/2026-09-12-precision-follows-the-backend.md).
- The Rust candidate list for Linux was empty, and nothing logged why.

## Decision

The build, not the OS, says whether a GPU exists. Rust already reported that
fact: `onnx_get_available_providers` marks `auto` as `is_gpu: false` on Linux.
The probe now asks for it (`detectNativeGpu`, `Probe.hasNativeGpu`):

- With no GPU provider, auto's chain is `['native-cpu']`, so it recommends fp32
  with the `nativeCpu` reason.
- The selector shows **Native - GPU** as unavailable ("This build has no GPU
  acceleration yet"). A stored `native` preference is shown as **Native - CPU
  only**, which is what runs.
- The Linux candidate list logs that the build has no GPU execution provider.

If the question fails, the answer is treated as "GPU present", which is the old
behaviour. The native chain still falls back to the CPU.

## What a Linux GPU would take

Done the same day for Linux x86_64: see
[Linux x86_64 reaches the GPU through WebGPU on Dawn](2026-12-05-linux-webgpu-ep.md).

`ort` 2.0.0-rc.15 publishes these x86_64 Linux distributions (`dist.tsv`):
`none`, `cuda13,tensorrt,nvrtx`, `nvrtx`, `migraphx`, `openvino`, `webgpu`.
None is published for aarch64 beyond `none` and CUDA.

- **CUDA / TensorRT / NV TensorRT RTX / MIGraphX** need the vendor runtime on
  the user's machine. The CUDA one is several GB. The #260 reporter has an
  NVIDIA driver with OpenCL and Vulkan, but no CUDA toolkit.
- **`webgpu`** is the one that fits. It is ONNX Runtime's WebGPU EP on Dawn,
  which uses Vulkan on Linux, so it would serve NVIDIA, AMD and Intel through
  their ordinary drivers. Its cost:
  - The tarball is 15.4 MB against 10.7 MB for the CPU one. The ORT library is
    static, but Dawn is not: `ort-sys` emits `rustc-link-lib=webgpu_dawn`, so
    the binary gets a hard `NEEDED` on a 12 MB `libwebgpu_dawn.so`.
  - Every Linux bundle (AppImage, deb, rpm) must carry that library, with an
    rpath that finds it. A miss means the app does not start at all, which is
    worse than today. `_verify-linux-appimage.yml` would catch that for the
    AppImage.
  - Dawn needs only libc and libstdc++ (`NEEDED`) and `dlopen`s
    `libvulkan.so.1`. A machine without Vulkan should fail to register the EP
    and fall back to the CPU. That is untested.
  - The feature must be limited to `x86_64`.
  - The `pickQuantization` cell for it would start UNTESTED.
  - CI has no Linux GPU, so a real check needs a nightly build tested on the
    hardware, for example by the reporter.

## Learnings

- A GPU option that is always shown is a claim. When a build cannot honour it,
  the UI must say so, or the user debugs our packaging.
- A per-OS branch in `pickQuantization` silently covered a third OS. Gate on
  what the build reports, not on what the user agent says.

/**
 * Auto-config: probe the runtime environment, pick the best model
 * + backend chain. Goal — the user never picks a model or a backend.
 *
 * `pickConfig` is pure. `probeEnvironment` asks the host: the WebGPU adapter,
 * and on desktop which execution providers the native build carries.
 */

import { isTauriApp } from '@kaya/platform';
import { getTauriInvoke, type ExecutionProviderInfo } from './tauri-utils';

export type BackendId =
  | 'webgpu' // Browser WebGPU via ORT-Web
  | 'wasm' // Browser WASM via ORT-Web
  | 'native-gpu' // Tauri: native ORT with a GPU EP (CoreML, DirectML, NNAPI, WebGPU on Linux)
  | 'native-cpu'; // Tauri: native ORT, CPU EP

export type Quantization = 'fp16' | 'fp32' | 'uint8';

export type ModelId = 'kata1-b28-latest';

export const CANONICAL_MODEL: ModelId = 'kata1-b28-latest';

/** Host operating system, as far as the renderer can tell. */
export type HostOS = 'macos' | 'windows' | 'linux' | 'android' | 'ios' | 'unknown';

/** What we observed about the host. */
export interface Probe {
  isTauri: boolean;
  /**
   * Desktop: whether the native build carries a GPU execution provider. The
   * Linux build ships ONNX Runtime's CPU distribution only (#260).
   */
  hasNativeGpu: boolean;
  os: HostOS;
  hasWebGPU: boolean;
  hasShaderF16: boolean;
  threads: number;
  approxRamMB: number | null;
}

/** Stable identifiers for the auto-pick explanation shown in the status pill.
 *
 * The picker returns one of these instead of prose so the UI can translate it:
 * these labels are user-facing and the value used to be a hardcoded English
 * sentence. The UI looks each up at `aiConfig.backendReason.<reason>`; the
 * names here are deliberately the i18n sub-keys to keep that mapping trivial.
 * `AUTO_PICK_REASONS` is the runtime list, used by the coverage test. */
export const AUTO_PICK_REASONS = [
  'nativeGpu',
  'nativeCpu',
  'webgpu',
  'webgpuNoF16',
  'wasmNativeUnavailable',
  'wasmNoGpu',
] as const;

export type AutoPickReason = (typeof AUTO_PICK_REASONS)[number];

/** What we picked, plus the reason id behind it for the status pill. */
export interface AutoPick {
  modelId: ModelId;
  quantization: Quantization;
  backendChain: BackendId[]; // first = preferred, rest = fallback
  reason: AutoPickReason;
}

/** Probe the runtime. Async because WebGPU adapter detection is async. */
export async function probeEnvironment(): Promise<Probe> {
  const isTauri = isTauriApp();
  const os = detectOS();
  const { hasWebGPU, hasShaderF16 } = await detectWebGPU();
  const hasNativeGpu = isTauri && (await detectNativeGpu());

  const threads =
    typeof navigator !== 'undefined' && navigator.hardwareConcurrency
      ? Math.min(8, navigator.hardwareConcurrency)
      : 4;

  const approxRamMB =
    typeof navigator !== 'undefined' && (navigator as any).deviceMemory
      ? (navigator as any).deviceMemory * 1024
      : null;

  return {
    isTauri,
    hasNativeGpu,
    os,
    hasWebGPU,
    hasShaderF16,
    threads,
    approxRamMB,
  };
}

/**
 * Decide the backend chain + quantization. Deterministic — given the same
 * probe, always picks the same config.
 */
export function pickConfig(probe: Probe): AutoPick {
  const backendChain = pickBackendChain(probe);
  const preferred = backendChain[0];
  const quantization = pickQuantization(preferred, probe);
  const reason = pickReason(preferred, probe);

  return {
    modelId: CANONICAL_MODEL,
    quantization,
    backendChain,
    reason,
  };
}

// --- internals -------------------------------------------------------------

/**
 * Best-effort OS detection from the user agent. Only ever used to pick a
 * default, never to gate a capability — anything that can be tested at
 * runtime (WebGPU, `shader-f16`, EP registration) is tested instead.
 */
function detectOS(): HostOS {
  if (typeof navigator === 'undefined') return 'unknown';
  const ua = `${navigator.userAgent ?? ''} ${navigator.platform ?? ''}`.toLowerCase();
  if (/android/.test(ua)) return 'android';
  if (/iphone|ipad|ipod/.test(ua)) return 'ios';
  if (/win/.test(ua)) return 'windows';
  // Order matters: macOS user agents contain "like Mac OS X" on iOS too,
  // which the iOS branch above has already claimed.
  if (/mac/.test(ua)) return 'macos';
  if (/linux|x11/.test(ua)) return 'linux';
  return 'unknown';
}

async function detectWebGPU(): Promise<{ hasWebGPU: boolean; hasShaderF16: boolean }> {
  if (typeof navigator === 'undefined' || !('gpu' in navigator)) {
    return { hasWebGPU: false, hasShaderF16: false };
  }
  try {
    const gpu = (navigator as any).gpu;
    const adapter = await gpu.requestAdapter({ powerPreference: 'high-performance' });
    if (!adapter) return { hasWebGPU: false, hasShaderF16: false };
    const hasShaderF16 = adapter.features?.has?.('shader-f16') ?? false;
    return { hasWebGPU: true, hasShaderF16 };
  } catch {
    return { hasWebGPU: false, hasShaderF16: false };
  }
}

/**
 * Whether the native build carries a GPU execution provider, as the Rust side
 * reports it (`onnx_get_available_providers`). Asked, not inferred from the OS:
 * the answer belongs to the ONNX Runtime distribution the build links.
 */
export async function detectNativeGpu(): Promise<boolean> {
  if (!isTauriApp()) return false;
  const invoke = getTauriInvoke();
  // Unknown: try the GPU first as before; the native chain falls back to the CPU.
  if (!invoke) return true;
  try {
    const providers = await invoke<ExecutionProviderInfo[]>('onnx_get_available_providers');
    return providers.some(provider => provider.isGpu);
  } catch {
    return true;
  }
}

function pickBackendChain(probe: Probe): BackendId[] {
  if (probe.isTauri) {
    // Desktop: native ORT, GPU then CPU. WebGPU is unavailable in Tauri
    // WebView on macOS/Linux (see specs/2026-05-03-webgpu-unavailable-in-tauri-webview).
    // A build without a GPU provider (Linux) goes straight to the CPU, so the
    // precision recommended is the one for the backend it lands on.
    return probe.hasNativeGpu ? ['native-gpu', 'native-cpu'] : ['native-cpu'];
  }
  // Web: WebGPU if present, WASM otherwise.
  return probe.hasWebGPU ? ['webgpu', 'wasm'] : ['wasm'];
}

/**
 * Pick the precision that is fastest on the backend we expect to land on.
 *
 * fp16 and uint8 are lossy transforms of the same weights, so neither can be
 * *more* accurate than fp32: where fp32 is also the fastest, it strictly
 * dominates and there is no trade-off to offer the user. The only axis the
 * app cannot infer is download / disk / memory footprint (280 / 140 / 72 MB),
 * which is why the variant list stays available as a manual override.
 *
 * Every cell below is tagged with how it is known. The previous version of
 * this function generalised one Linux/AMD machine's numbers — measured with
 * Python ORT, on a different model (b18c384, not the shipped b28c512) — into
 * global rules, and all three of its claims turned out to be false on macOS:
 * fp16 does not crash the CPU EP there (3% slower), uint8 is not 1.7x slower
 * than fp32 on CPU (19% *faster* at batch 1), and fp16 is not the fast path
 * on a GPU EP (8% slower than fp32 on CoreML at batch 16).
 * See specs/2026-09-12-precision-follows-the-backend.md.
 *
 * Rule for editing this function: change a cell only with a measurement on
 * that platform, with the shipped model, through our own stack.
 * `apps/desktop/src-tauri/examples/ep_bench.rs` is the tool for the native
 * backends.
 */
function pickQuantization(preferred: BackendId, probe: Probe): Quantization {
  switch (preferred) {
    case 'native-gpu':
      // MEASURED (macOS / CoreML, M3 Max, b28c512, ONNX Runtime 1.31): fp32 beats
      // fp16 at every batch size, and uint8 is catastrophic (23x slower than fp32).
      // UNTESTED (Windows / DirectML): no measurement exists on any Windows
      // GPU. fp16 is kept there because it is what the app has always shipped
      // — switching to a 280 MB download on a guess would repeat exactly the
      // mistake this comment documents.
      // UNTESTED (Linux / WebGPU on Dawn through Vulkan): fp32, the precision
      // every adapter runs. fp16 needs the adapter's `shader-f16`, which the
      // renderer cannot see for the native device, and a model the GPU refuses
      // lands on the CPU, where fp16 is the slower precision.
      if (probe.os === 'macos' || probe.os === 'linux') return 'fp32';
      return 'fp16';
    case 'webgpu':
      // RUNTIME-CHECKED: without the `shader-f16` adapter feature, fp16 is
      // emulated as fp32 and is strictly slower. This is the one cell that
      // tests a capability instead of assuming one.
      return probe.hasShaderF16 ? 'fp16' : 'fp32';
    case 'wasm':
    case 'native-cpu':
      // fp32 is the always-works baseline and the precision the native chain
      // falls back onto, so it is what a download must be safe for.
      return 'fp32';
  }
}

/**
 * Why this backend was preferred, as a translatable reason id.
 *
 * Kept deliberately terse: the label renders in the settings header next to the
 * close button, so it has to survive a 320 px viewport. Says nothing about
 * precision: this describes the *recommended* config, while the pill renders it
 * next to the backend and precision actually loaded, and the user is free to
 * run a variant we did not recommend.
 */
function pickReason(backend: BackendId, probe: Probe): AutoPickReason {
  switch (backend) {
    case 'native-gpu':
      return 'nativeGpu';
    case 'native-cpu':
      return 'nativeCpu';
    case 'webgpu':
      return probe.hasShaderF16 ? 'webgpu' : 'webgpuNoF16';
    case 'wasm':
      return probe.isTauri ? 'wasmNativeUnavailable' : 'wasmNoGpu';
  }
}

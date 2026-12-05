/**
 * Tauri Engine Types and Utilities
 *
 * Types, interfaces, and helper functions used by the TauriEngine.
 */

import { isTauriApp } from '@kaya/platform';
import type { BaseEngineConfig } from './base-engine';

// Alias kept for the public `@kaya/ai-engine/tauri-engine` export surface.
export const isTauriEnvironment = isTauriApp;

/**
 * Progress info for model upload
 */
export interface UploadProgress {
  /** Current stage: 'checking-cache' | 'uploading' | 'initializing' */
  stage: 'checking-cache' | 'uploading' | 'initializing';
  /** Progress percentage (0-100) */
  progress: number;
  /** Human-readable message */
  message: string;
}

/**
 * Execution provider preference for native ONNX Runtime
 */
export type ExecutionProviderPreference =
  'auto' | 'coreml' | 'directml' | 'nnapi' | 'webgpu' | 'cpu';

/**
 * Information about an execution provider
 */
export interface ExecutionProviderInfo {
  /** Provider name */
  name: string;
  /** Whether it uses GPU acceleration */
  isGpu: boolean;
  /** Whether the loaded model uses fp16 I/O tensors */
  isFp16: boolean;
  /** Human-readable description */
  description: string;
}

export interface TauriEngineConfig extends BaseEngineConfig {
  /** ArrayBuffer of the ONNX model (will be uploaded in chunks to Rust) */
  modelBuffer?: ArrayBuffer;

  /** Path to the ONNX model file on disk */
  modelPath?: string;

  /** Model ID for caching (e.g., model name or hash) */
  modelId?: string;

  /** Enable debug logging */
  debug?: boolean;

  /** Callback for upload progress updates */
  onProgress?: (progress: UploadProgress) => void;

  /**
   * Execution provider preference for native ONNX Runtime
   * - 'auto': Best available (GPU first, then CPU)
   * - 'coreml': Apple CoreML (macOS); needs the `coreml` cargo feature,
   *   which the shipped build leaves off — falls back to CPU without it
   * - 'directml': Windows DirectML
   * - 'nnapi': Android NNAPI (Android Neural Networks API)
   * - 'webgpu': WebGPU on Dawn, through Vulkan (Linux x86_64)
   * - 'cpu': CPU only
   *
   * Linux on other architectures has no GPU entry: the ONNX Runtime build
   * there is CPU-only, so 'auto' resolves to CPU. The backend reports the
   * provider that actually registered, never the one that was requested.
   */
  executionProvider?: ExecutionProviderPreference;
}

/**
 * History move entry for the Tauri backend
 */
export interface HistoryMove {
  color: number;
  x: number;
  y: number;
}

/**
 * Analysis options for the Tauri backend
 */
export interface TauriAnalysisOptions {
  komi: number;
  nextToPlay?: string;
  history: HistoryMove[];
  /** The ko: `sign` may not play at `vertex` this move. */
  koInfo?: { sign: number; vertex: [number, number] } | null;
}

/**
 * Batch input for the Tauri backend
 */
export interface TauriBatchInput {
  signMap: number[][];
  options: TauriAnalysisOptions;
}

/**
 * Type for the Tauri invoke function
 */
export type TauriInvokeFn = <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>;

/**
 * Type for a Tauri event unlisten function
 */
export type TauriUnlistenFn = () => void;

/**
 * Type for the Tauri listen function
 */
export type TauriListenFn = <T>(
  event: string,
  handler: (event: { payload: T }) => void
) => Promise<TauriUnlistenFn>;

/**
 * Get the Tauri invoke function from the global window object
 * This does NOT use dynamic imports to avoid bundler issues
 */
export function getTauriInvoke(): TauriInvokeFn | null {
  if (!isTauriApp()) {
    return null;
  }

  try {
    const w = window as Record<string, any>;

    // Tauri v2 with withGlobalTauri: true
    if (w.__TAURI__?.core?.invoke) {
      return w.__TAURI__.core.invoke;
    }

    // Tauri v2 internals
    if (w.__TAURI_INTERNALS__?.invoke) {
      return w.__TAURI_INTERNALS__.invoke;
    }

    return null;
  } catch {
    return null;
  }
}

/**
 * Get the Tauri event listen function from the global window object
 */
export function getTauriListen(): TauriListenFn | null {
  if (!isTauriApp()) {
    return null;
  }

  try {
    const w = window as Record<string, any>;

    // Tauri v2 with withGlobalTauri: true
    if (w.__TAURI__?.event?.listen) {
      return w.__TAURI__.event.listen;
    }

    // Tauri v2 internals
    if (w.__TAURI_INTERNALS__?.event?.listen) {
      return w.__TAURI_INTERNALS__.event.listen;
    }

    return null;
  } catch {
    return null;
  }
}

// Chunk size for model upload (1MB per chunk for responsive UI)
// Smaller chunks = more responsive UI during upload
export const CHUNK_SIZE = 1 * 1024 * 1024;

/**
 * Convert a chunk of bytes to base64 string efficiently
 */
export function chunkToBase64(chunk: Uint8Array): string {
  // Use btoa with smaller sub-chunks to avoid call stack issues
  const BATCH_SIZE = 32768;
  let binary = '';
  for (let i = 0; i < chunk.length; i += BATCH_SIZE) {
    const end = Math.min(i + BATCH_SIZE, chunk.length);
    const subChunk = chunk.subarray(i, end);
    for (let j = 0; j < subChunk.length; j++) {
      binary += String.fromCharCode(subChunk[j]);
    }
  }
  return btoa(binary);
}

/**
 * Yield to the event loop to keep UI responsive
 */
export function yieldToUI(): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, 0));
}

/**
 * Run a native analysis command. When it fails because the native engine is
 * gone (`lost` matches the error), report that through `onLost` before
 * rethrowing: every later call would fail the same way until the owner builds
 * a new engine.
 */
export async function invokeReportingLoss<T>(
  invoke: TauriInvokeFn,
  cmd: string,
  args: Record<string, unknown>,
  lost: RegExp,
  onLost: (error: Error) => void
): Promise<T> {
  try {
    return await invoke<T>(cmd, args);
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    if (lost.test(message)) onLost(new Error(message));
    throw e;
  }
}

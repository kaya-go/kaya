/**
 * Unit tests for the auto-config decision table.
 *
 * `pickQuantization` is a table of platform claims, and the previous version
 * of it generalised one machine's benchmark into global rules that turned out
 * to be false (specs/2026-09-12-precision-follows-the-backend.md). These
 * tests pin the cells that have an actual measurement behind them, so that
 * changing one is a deliberate act with a visible diff rather than a tweak.
 */

import { describe, test, expect } from 'bun:test';
import { AUTO_PICK_REASONS, pickConfig, type HostOS, type Probe } from '../src/auto-config';

function probe(overrides: Partial<Probe> = {}): Probe {
  return {
    isTauri: false,
    hasNativeGpu: false,
    os: 'unknown',
    hasWebGPU: false,
    hasShaderF16: false,
    threads: 8,
    approxRamMB: null,
    ...overrides,
  };
}

const desktop = (os: HostOS, overrides: Partial<Probe> = {}) =>
  probe({ isTauri: true, hasNativeGpu: os !== 'linux', os, ...overrides });

describe('pickQuantization', () => {
  test('macOS desktop gets fp32 — measured faster than fp16 on CoreML', () => {
    expect(pickConfig(desktop('macos')).quantization).toBe('fp32');
  });

  test('Windows desktop keeps fp16 — DirectML has never been measured', () => {
    expect(pickConfig(desktop('windows')).quantization).toBe('fp16');
  });

  test('WebGPU takes fp16 only when the adapter reports shader-f16', () => {
    const withF16 = probe({ hasWebGPU: true, hasShaderF16: true });
    const withoutF16 = probe({ hasWebGPU: true, hasShaderF16: false });
    expect(pickConfig(withF16).quantization).toBe('fp16');
    expect(pickConfig(withoutF16).quantization).toBe('fp32');
  });

  test('WASM falls back to fp32, the always-works precision', () => {
    expect(pickConfig(probe()).quantization).toBe('fp32');
  });

  test('uint8 is never auto-selected on any host', () => {
    const hosts: Probe[] = [
      desktop('macos'),
      desktop('windows'),
      desktop('linux'),
      probe({ hasWebGPU: true, hasShaderF16: true }),
      probe(),
    ];
    for (const p of hosts) {
      expect(pickConfig(p).quantization).not.toBe('uint8');
    }
  });
});

describe('pickBackendChain', () => {
  test('desktop tries the native GPU before the CPU when the build has one', () => {
    expect(pickConfig(desktop('macos')).backendChain).toEqual(['native-gpu', 'native-cpu']);
    expect(pickConfig(desktop('windows')).backendChain).toEqual(['native-gpu', 'native-cpu']);
  });

  test('a build without a GPU provider goes straight to the CPU (Linux, #260)', () => {
    const linux = pickConfig(desktop('linux'));
    expect(linux.backendChain).toEqual(['native-cpu']);
    // Not the fp16 meant for DirectML: the engine lands on the CPU EP.
    expect(linux.quantization).toBe('fp32');
    expect(linux.reason).toBe('nativeCpu');
  });

  test('the build, not the OS, decides: a Linux build with a GPU provider tries it', () => {
    const linux = pickConfig(desktop('linux', { hasNativeGpu: true }));
    expect(linux.backendChain).toEqual(['native-gpu', 'native-cpu']);
    // WebGPU on Dawn: fp32 runs on every adapter, fp16 needs shader-f16.
    expect(linux.quantization).toBe('fp32');
  });

  test('the browser falls back to WASM without WebGPU', () => {
    expect(pickConfig(probe({ hasWebGPU: true })).backendChain).toEqual(['webgpu', 'wasm']);
    expect(pickConfig(probe()).backendChain).toEqual(['wasm']);
  });
});

describe('pickReason', () => {
  test('every pick reports one of the translatable reason ids', () => {
    const hosts: Probe[] = [
      desktop('macos'),
      desktop('linux'),
      probe({ hasWebGPU: true, hasShaderF16: true }),
      probe({ hasWebGPU: true, hasShaderF16: false }),
      probe(),
      { ...probe(), isTauri: true },
    ];
    for (const p of hosts) {
      const { reason } = pickConfig(p);
      expect(AUTO_PICK_REASONS).toContain(reason as (typeof AUTO_PICK_REASONS)[number]);
    }
  });

  test('says nothing about precision — the pill reports what actually loaded', () => {
    // The reason is an id rather than prose, so the guarantee is structural:
    // no id may name a *model precision*. `webgpuNoF16` is allowed through —
    // shader-f16 is a GPU capability, not a quantization.
    for (const reason of AUTO_PICK_REASONS) {
      expect(reason).not.toMatch(/fp16|fp32|uint8|int8/i);
    }
  });
});

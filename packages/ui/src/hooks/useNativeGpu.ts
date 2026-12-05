import { useEffect, useState } from 'react';
import { detectNativeGpu } from '@kaya/ai-engine';

/** One answer per session: the providers a build carries never change. */
let nativeGpu: Promise<boolean> | null = null;

/**
 * Whether the desktop build carries a GPU execution provider, so the backend
 * selector does not offer a GPU the build cannot use (the Linux build ships
 * ONNX Runtime's CPU distribution only, #260).
 *
 * Returns `null` until the answer arrives; callers treat that as available,
 * which is what they showed before asking.
 */
export function useNativeGpu(): boolean | null {
  const [available, setAvailable] = useState<boolean | null>(null);

  useEffect(() => {
    let cancelled = false;
    nativeGpu ??= detectNativeGpu();
    nativeGpu.then(
      value => {
        if (!cancelled) setAvailable(value);
      },
      () => {}
    );
    return () => {
      cancelled = true;
    };
  }, []);

  return available;
}

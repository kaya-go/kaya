/**
 * Read the desktop app's on-disk models.
 *
 * On Tauri, downloaded models live in `<app_data>/models/<diskId>.onnx` and
 * IndexedDB holds only their metadata — re-reading `$APPDATA` through
 * `plugin-fs` is rejected on Linux (#103), so the bytes never get mirrored.
 * That makes this listing, not `getStoredModelIds()`, the answer to "is this
 * model downloaded?" on desktop (#123).
 */

import { isTauriApp } from '@kaya/platform';
import { lookupIds, toDiskLookupIds } from './modelIds';
import { resolveModelLookupIds } from './modelStorage';
import type { StoredModelMetadata } from './modelStorage';

/** A model file sitting in the desktop app's models directory. */
export interface DiskModel {
  size: number;
  /** Last-modified time in ms since epoch. */
  modified: number;
}

/** Disk models keyed by disk id (see `toDiskId`). */
export async function listDiskModels(): Promise<Map<string, DiskModel>> {
  const byId = new Map<string, DiskModel>();
  if (!isTauriApp()) return byId;

  try {
    const { invoke } = await import('@tauri-apps/api/core');
    const cached =
      await invoke<Array<{ modelId: string; size: number; modified: number }>>(
        'onnx_list_cached_models'
      );
    for (const entry of cached) {
      byId.set(entry.modelId, { size: entry.size, modified: entry.modified });
    }
  } catch (err) {
    // An older desktop binary won't have the command; fall back to IndexedDB.
    console.warn('[AI:Download] Could not list disk models:', err);
  }

  return byId;
}

function diskIdsForMeta(meta: StoredModelMetadata): string[] {
  return toDiskLookupIds(lookupIds(meta));
}

function diskModelForLookupIds(
  diskModels: Map<string, DiskModel>,
  ids: readonly string[]
): DiskModel | undefined {
  for (const id of ids) {
    const entry = diskModels.get(id);
    if (entry) return entry;
  }
  return undefined;
}

function claimLookupIds(
  claimed: Set<string>,
  diskModels: Map<string, DiskModel>,
  ids: readonly string[]
): void {
  for (const id of ids) {
    if (diskModels.has(id)) claimed.add(id);
  }
}

async function diskIdsForModelId(modelId: string): Promise<string[]> {
  return toDiskLookupIds(await resolveModelLookupIds(modelId));
}

/** Disk model for stored metadata: canonical disk id, then legacy disk ids. */
export function diskModel(
  diskModels: Map<string, DiskModel>,
  meta: StoredModelMetadata
): DiskModel | undefined {
  return diskModelForLookupIds(diskModels, diskIdsForMeta(meta));
}

/** Mark every disk id that belongs to `meta` as claimed. */
export function claimDiskIds(
  claimed: Set<string>,
  diskModels: Map<string, DiskModel>,
  meta: StoredModelMetadata
): void {
  claimLookupIds(claimed, diskModels, diskIdsForMeta(meta));
}

/** Delete every disk model file that belongs to `modelId`. */
export async function deleteDiskModel(modelId: string): Promise<void> {
  if (!isTauriApp()) return;
  try {
    const { invoke } = await import('@tauri-apps/api/core');
    for (const id of await diskIdsForModelId(modelId)) {
      await invoke('onnx_delete_cached_model', { modelId: id });
    }
  } catch (err) {
    console.warn('[AI:Download] Failed to delete disk model:', err);
  }
}

/** After a write under the canonical id, drop leftover legacy disk files. */
export async function deleteLegacyDiskModel(modelId: string): Promise<void> {
  if (!isTauriApp()) return;
  const [, ...aliases] = await diskIdsForModelId(modelId);
  if (aliases.length === 0) return;
  try {
    const { invoke } = await import('@tauri-apps/api/core');
    for (const id of aliases) {
      await invoke('onnx_delete_cached_model', { modelId: id });
    }
  } catch (err) {
    console.warn('[AI:Download] Failed to delete legacy disk model:', err);
  }
}

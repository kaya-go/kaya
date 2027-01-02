/**
 * Canonical ids, lookup ids, and disk ids for library models.
 *
 * Predefined metadata uses `name.quant.onnx`. User uploads use the file's SHA-256
 * (base64url, no padding) — the same string as `StoredModelMetadata.hash`.
 * Both are also the analysis store key and the SGF `KA` `mid`.
 *
 * A disk id is the storage id with characters outside `[a-zA-Z0-9-_]` folded
 * to `_`, so it is a legal file stem under the desktop models directory.
 *
 * Lookups try the canonical id first, then legacy keys, so bytes, disk files
 * and analysis written under a previous id keep working until a later write
 * replaces them:
 * - predefined: `katago-latest*`, `katago-strongest*`
 * - user upload: `{displayName}-{hash12}`, and the filename `mid`
 *   (`name.quant.onnx`) from before the storage id was the analysis key
 *
 * Predefined aliases map through a table. A user-upload legacy id needs the
 * library metadata (`hash`, `displayName`). Callers that already hold metadata
 * pass it; callers that only have a string pass the library.
 */

import type { ModelQuantization, StoredModelMetadata } from './modelStorage';

/** Fields that name a model for canonical and lookup ids. */
export type ModelIdMeta = {
  id: string;
  name?: string | null;
  displayName?: string | null;
  hash?: string | null;
  isUserModel?: boolean;
};

/** KataGo network shipped as a predefined model. */
export const NETWORK_KATA1_B28C512NBT = 'kata1-b28c512nbt-s12043015936-d5616446734';

/** Canonical storage id for one precision of a predefined model: `{network}.{quantization}.onnx`. */
export function predefinedModelId(quantization: ModelQuantization): string {
  return `${NETWORK_KATA1_B28C512NBT}.${quantization}.onnx`;
}

/** Legacy predefined storage ids → canonical predefined ids. */
const LEGACY_PREDEFINED_IDS: Record<string, string> = {
  'katago-latest': predefinedModelId('fp32'),
  'katago-latest-fp16': predefinedModelId('fp16'),
  'katago-latest-quant': predefinedModelId('uint8'),
  'katago-strongest': predefinedModelId('fp32'),
  'katago-strongest-fp16': predefinedModelId('fp16'),
  'katago-strongest-quant': predefinedModelId('uint8'),
};

/** SHA-256 as base64url without padding is always 43 characters. */
const USER_UPLOAD_HASH_ID = /^[A-Za-z0-9_-]{43}$/;

/** True when `id` is a user-upload storage id (the file hash). */
function isUserUploadHashId(id: string): boolean {
  return USER_UPLOAD_HASH_ID.test(id);
}

/**
 * Legacy user-upload storage id. `displayName` is the filename without
 * `.onnx`; `hash` is the full SHA-256 base64url string.
 */
function legacyUserUploadId(displayName: string, hash: string): string {
  return `${displayName}-${hash.slice(0, 12)}`;
}

function displayNameOf(meta: ModelIdMeta): string {
  if (meta.displayName) return meta.displayName;
  const base = (meta.name ?? meta.id).split(/[/\\]/).pop() ?? meta.name ?? meta.id;
  return base.replace(/\.onnx$/i, '') || base;
}

/** Canonical predefined id for a stored id; user-upload ids pass through. */
function canonicalPredefinedId(id: string): string {
  return LEGACY_PREDEFINED_IDS[id] ?? id;
}

function isUserMeta(meta: ModelIdMeta): boolean {
  return Boolean(meta.isUserModel) || isUserUploadHashId(meta.id);
}

/** Canonical id of this metadata. User metadata without a hash keeps `id`. */
function canonicalIdFromMeta(meta: ModelIdMeta): string {
  if (isUserMeta(meta)) return meta.hash ?? meta.id;
  return canonicalPredefinedId(meta.id);
}

function addId(ids: string[], id: string | null | undefined): void {
  if (id && !ids.includes(id)) ids.push(id);
}

/**
 * Stored metadata that `id` names: canonical id, file hash, or a legacy
 * user-upload / predefined key.
 */
function findMetadata(
  library: readonly StoredModelMetadata[],
  id: string
): StoredModelMetadata | undefined {
  const canonical = canonicalPredefinedId(id);
  return library.find(meta => {
    if (meta.id === id || meta.id === canonical || meta.hash === id) return true;
    if (!isUserMeta(meta) || !meta.hash) return false;
    return legacyUserUploadId(displayNameOf(meta), meta.hash) === id;
  });
}

function lookupIdsFromMeta(meta: ModelIdMeta): string[] {
  if (!isUserMeta(meta)) return predefinedLookupIds(meta.id);

  const ids: string[] = [];
  addId(ids, canonicalIdFromMeta(meta));
  addId(ids, meta.id);
  addId(ids, meta.hash);
  if (meta.hash) addId(ids, legacyUserUploadId(displayNameOf(meta), meta.hash));
  return ids;
}

/** Canonical id, then predefined legacy keys. User ids pass through with no alias. */
function predefinedLookupIds(id: string): string[] {
  const canonical = canonicalPredefinedId(id);
  const aliases = Object.keys(LEGACY_PREDEFINED_IDS).filter(
    legacy => LEGACY_PREDEFINED_IDS[legacy] === canonical && legacy !== canonical
  );
  return [canonical, ...aliases];
}

/**
 * Canonical id. With metadata, user uploads map to the file hash. With only a
 * string, predefined aliases map through the table; a user-upload legacy id
 * needs `library` to recover the hash.
 */
export function canonicalId(meta: ModelIdMeta): string;
export function canonicalId(id: string, library: readonly StoredModelMetadata[]): string;
export function canonicalId(
  metaOrId: ModelIdMeta | string,
  library?: readonly StoredModelMetadata[]
): string {
  if (typeof metaOrId !== 'string') return canonicalIdFromMeta(metaOrId);
  const meta = library ? findMetadata(library, metaOrId) : undefined;
  if (meta) return canonicalIdFromMeta(meta);
  return canonicalPredefinedId(metaOrId);
}

/**
 * Lookup ids: canonical first, then every legacy key that may still hold the
 * bytes or analysis. A user-upload hash has no alias unless metadata (or the
 * library) supplies `hash` and `displayName`.
 */
export function lookupIds(meta: ModelIdMeta): string[];
export function lookupIds(id: string, library: readonly StoredModelMetadata[]): string[];
export function lookupIds(
  metaOrId: ModelIdMeta | string,
  library?: readonly StoredModelMetadata[]
): string[] {
  if (typeof metaOrId !== 'string') return lookupIdsFromMeta(metaOrId);
  const meta = library ? findMetadata(library, metaOrId) : undefined;
  if (meta) return lookupIdsFromMeta(meta);
  return predefinedLookupIds(metaOrId);
}

/** Filesystem-safe disk id. Dots become `_`. */
export function toDiskId(modelId: string): string {
  return modelId.replace(/[^a-zA-Z0-9-_]/g, '_');
}

/** Disk ids for lookup ids, canonical first, duplicates dropped. */
export function toDiskLookupIds(ids: readonly string[]): string[] {
  return [...new Set(ids.map(toDiskId))];
}

/**
 * Rewrite stored metadata ids to the canonical form. Predefined aliases become
 * `name.quant.onnx`; user metadata with a hash becomes that hash. Two metadata
 * entries that alias to the same id collapse to the one that still has a hash.
 */
export function canonicalizeStoredLibrary(rows: StoredModelMetadata[]): {
  rows: StoredModelMetadata[];
  changed: boolean;
} {
  const byId = new Map<string, StoredModelMetadata>();
  let changed = false;
  for (const meta of rows) {
    const id = canonicalId(meta);
    if (id !== meta.id) changed = true;
    const next = id === meta.id ? meta : { ...meta, id };
    const prev = byId.get(id);
    if (!prev) {
      byId.set(id, next);
      continue;
    }
    changed = true;
    if (!prev.hash && next.hash) byId.set(id, next);
  }
  return { rows: [...byId.values()], changed };
}

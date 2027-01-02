/**
 * Utility for storing AI models in IndexedDB
 * This allows persisting large model files (10-100MB) that won't fit in localStorage
 *
 * Storage structure:
 * - models store: Individual model data keyed by model ID
 * - metadata store: Model metadata and library state
 */

import { canonicalId, lookupIds } from './modelIds';

const DB_NAME = 'KayaDB';
const MODELS_STORE = 'models';
const METADATA_STORE = 'model_metadata';
const LIBRARY_KEY = 'model_library';
const SELECTED_MODEL_KEY = 'selected_model';
const DB_VERSION = 2; // Bumped for new structure

// Legacy key for migration
const LEGACY_MODEL_KEY = 'custom_katago_model';

export type ModelQuantization = 'fp32' | 'fp16' | 'uint8';

/**
 * `{name}.{quantization}.onnx` → network name, precision and label.
 * A file with no precision token keeps the stem as `name` and leaves
 * `quantization` unset. `displayName` is the filename without `.onnx`.
 * Call once, when the file enters the library.
 */
export function parseModelFilename(
  filename: string
): Pick<StoredModelMetadata, 'name' | 'quantization' | 'displayName'> {
  const base = filename.split(/[/\\]/).pop() ?? filename;
  const stem = base.replace(/\.onnx$/i, '') || base;
  const match = stem.match(/^(.+)\.(fp32|fp16|uint8)$/i);
  if (!match) return { name: stem, displayName: stem };
  return {
    name: match[1],
    quantization: match[2].toLowerCase() as ModelQuantization,
    displayName: stem,
  };
}

/** SHA-256 of `buffer`, encoded as base64url without padding. */
export async function sha256Base64Url(buffer: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', buffer);
  const bytes = new Uint8Array(digest);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export interface StoredModelMetadata {
  /**
   * Library storage id. Predefined metadata uses `{name}.{quantization}.onnx`.
   * User uploads use the file SHA-256 (`hash`). Older predefined installs may
   * still have `katago-latest*` keys; older uploads may still have
   * `{displayName}-{hash12}`. Readers go through the lookup helpers.
   */
  id: string;
  /**
   * KataGo network name (`kata1-…` on katagotraining.org), or the filename
   * of a user upload. Every precision of one network shares this name.
   * Not include quantization and suffix, like `kata1-b28c512nbt-s12043015936-d5616446734`
   */
  name: string;
  /**
   * Which ONNX precision this metadata is. A standard filename is
   * `{name}.{quantization}.onnx`; user uploads set this from that token
   * when it is present, and leave it unset otherwise.
   */
  quantization?: ModelQuantization;
  /** Short label. Precision variants append FP16 / INT8; a user upload shows its filename without `.onnx`. */
  displayName: string;
  description: string;
  /** Byte size once the file is stored or on disk. Predefined metadata leaves this unset until download. */
  size?: number;
  date?: number;
  isUserModel?: boolean;
  url?: string;
  /** SHA-256 of the file bytes, base64url. Set for uploads and downloads so a second copy is rejected. */
  hash?: string;
}

/**
 * Open the IndexedDB database
 */
function openDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result);

    request.onupgradeneeded = event => {
      const db = (event.target as IDBOpenDBRequest).result;

      // Create models store if it doesn't exist
      if (!db.objectStoreNames.contains(MODELS_STORE)) {
        db.createObjectStore(MODELS_STORE);
      }

      // Create metadata store if it doesn't exist
      if (!db.objectStoreNames.contains(METADATA_STORE)) {
        db.createObjectStore(METADATA_STORE);
      }
    };
  });
}

/**
 * Save model data to IndexedDB
 */
export async function saveModelData(id: string, data: ArrayBuffer): Promise<void> {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(MODELS_STORE, 'readwrite');
    const store = transaction.objectStore(MODELS_STORE);
    const request = store.put(data, id);

    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve();
  });
}

async function loadModelDataExact(id: string): Promise<ArrayBuffer | null> {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(MODELS_STORE, 'readonly');
    const store = transaction.objectStore(MODELS_STORE);
    const request = store.get(id);

    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result || null);
  });
}

/**
 * Storage keys for `id`: the matching metadata's canonical id and aliases,
 * or the predefined aliases when the library has no such metadata.
 */
export async function resolveModelLookupIds(id: string): Promise<string[]> {
  return lookupIds(id, await loadModelLibrary());
}

/**
 * Load model data from IndexedDB. Tries the canonical id, then aliases, so a
 * download stored under `katago-latest-*` or an upload stored under
 * `{displayName}-{hash12}` still loads.
 */
export async function loadModelData(id: string): Promise<ArrayBuffer | null> {
  for (const key of await resolveModelLookupIds(id)) {
    const data = await loadModelDataExact(key);
    if (data) return data;
  }
  return null;
}

async function deleteModelDataExact(id: string): Promise<void> {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(MODELS_STORE, 'readwrite');
    const store = transaction.objectStore(MODELS_STORE);
    const request = store.delete(id);

    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve();
  });
}

/**
 * Delete model data from IndexedDB, including predefined and user-upload aliases.
 */
export async function deleteModelData(id: string): Promise<void> {
  for (const key of await resolveModelLookupIds(id)) {
    await deleteModelDataExact(key);
  }
}

/** Drop only the alias keys for `id`, leaving the current key. */
export async function deleteLegacyModelData(id: string): Promise<void> {
  const [, ...aliases] = await resolveModelLookupIds(id);
  for (const key of aliases) {
    await deleteModelDataExact(key);
  }
}

/**
 * Save model library metadata
 */
export async function saveModelLibrary(models: StoredModelMetadata[]): Promise<void> {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(METADATA_STORE, 'readwrite');
    const store = transaction.objectStore(METADATA_STORE);
    const request = store.put(models, LIBRARY_KEY);

    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve();
  });
}

/**
 * Load model library metadata
 */
export async function loadModelLibrary(): Promise<StoredModelMetadata[]> {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(METADATA_STORE, 'readonly');
    const store = transaction.objectStore(METADATA_STORE);
    const request = store.get(LIBRARY_KEY);

    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result || []);
  });
}

/**
 * Save selected model ID
 */
export async function saveSelectedModelId(id: string | null): Promise<void> {
  const canonical = id ? canonicalId(id, await loadModelLibrary()) : null;
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(METADATA_STORE, 'readwrite');
    const store = transaction.objectStore(METADATA_STORE);
    const request = canonical
      ? store.put(canonical, SELECTED_MODEL_KEY)
      : store.delete(SELECTED_MODEL_KEY);

    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve();
  });
}

/**
 * Load selected model ID
 */
export async function loadSelectedModelId(): Promise<string | null> {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(METADATA_STORE, 'readonly');
    const store = transaction.objectStore(METADATA_STORE);
    const request = store.get(SELECTED_MODEL_KEY);

    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const id = request.result as string | undefined;
      if (!id) {
        resolve(null);
        return;
      }
      void loadModelLibrary()
        .then(library => resolve(canonicalId(id, library)))
        .catch(reject);
    };
  });
}

/**
 * Check if a model has data stored
 */
export async function hasModelData(id: string): Promise<boolean> {
  const data = await loadModelData(id);
  return data !== null;
}

/**
 * Get all model IDs with stored data
 */
export async function getStoredModelIds(): Promise<string[]> {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(MODELS_STORE, 'readonly');
    const store = transaction.objectStore(MODELS_STORE);
    const request = store.getAllKeys();

    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result as string[]);
  });
}

// =============================================================================
// Legacy compatibility functions (for migration from old single-model storage)
// =============================================================================

/**
 * Save the model buffer or URL to IndexedDB (LEGACY - for backward compatibility)
 * @deprecated Use saveModelData instead
 */
export async function saveModel(
  model: ArrayBuffer | string,
  metadata?: { name?: string; date?: number; size?: number }
): Promise<void> {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(MODELS_STORE, 'readwrite');
    const store = transaction.objectStore(MODELS_STORE);
    const value = {
      data: model,
      ...metadata,
    };
    const request = store.put(value, LEGACY_MODEL_KEY);

    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve();
  });
}

/**
 * Load the model buffer or URL from IndexedDB (LEGACY - for backward compatibility)
 * @deprecated Use loadModelData instead
 */
export async function loadModel(): Promise<{
  data: ArrayBuffer | string;
  name?: string;
  date?: number;
  size?: number;
} | null> {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(MODELS_STORE, 'readonly');
    const store = transaction.objectStore(MODELS_STORE);
    const request = store.get(LEGACY_MODEL_KEY);

    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const result = request.result;
      if (!result) {
        resolve(null);
        return;
      }

      // Handle legacy format (raw ArrayBuffer or string)
      if (result instanceof ArrayBuffer || typeof result === 'string') {
        resolve({ data: result });
      } else {
        // New format (object)
        resolve(result);
      }
    };
  });
}

/**
 * Clear the stored model (LEGACY - for backward compatibility)
 * @deprecated Use deleteModelData instead
 */
export async function clearModel(): Promise<void> {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(MODELS_STORE, 'readwrite');
    const store = transaction.objectStore(MODELS_STORE);
    const request = store.delete(LEGACY_MODEL_KEY);

    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve();
  });
}

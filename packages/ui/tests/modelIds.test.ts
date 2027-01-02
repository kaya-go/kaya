/**
 * Predefined model storage ids are `name.quant.onnx`; user uploads are the
 * file hash. Lookups still have to find bytes and metadata stored under
 * legacy keys. Disk ids fold characters a file stem cannot keep.
 */

import { describe, expect, test } from 'bun:test';
import {
  canonicalId,
  canonicalizeStoredLibrary,
  toDiskLookupIds,
  lookupIds,
  NETWORK_KATA1_B28C512NBT,
  predefinedModelId,
  toDiskId,
} from '../src/services/modelIds';
import { analysisModelLookupIds, legacyAnalysisModelIds } from '../src/utils/libraryAnalyses';

const USER_HASH = 'ungWv48Bz-pBQUDeXa4iI7ADYaOWF3qctBD_YfIAFa0';

describe('predefined model ids', () => {
  test('uses the ONNX filename shape', () => {
    expect(predefinedModelId('fp16')).toBe(`${NETWORK_KATA1_B28C512NBT}.fp16.onnx`);
  });

  test('maps legacy predefined ids, including the dropped strongest lineup', () => {
    expect(canonicalId('katago-latest-fp16', [])).toBe(predefinedModelId('fp16'));
    expect(canonicalId('katago-strongest', [])).toBe(predefinedModelId('fp32'));
    expect(canonicalId('net-a-abc', [])).toBe('net-a-abc');
  });

  test('looks up the canonical id and every legacy alias', () => {
    expect(lookupIds(predefinedModelId('fp16'), [])).toEqual([
      predefinedModelId('fp16'),
      'katago-latest-fp16',
      'katago-strongest-fp16',
    ]);
    expect(lookupIds('net-a-abc', [])).toEqual(['net-a-abc']);
  });

  test('disk ids sanitize dots in the canonical storage id', () => {
    expect(toDiskLookupIds(lookupIds(predefinedModelId('fp16'), []))[0]).toBe(
      `${NETWORK_KATA1_B28C512NBT}_fp16_onnx`
    );
    expect(toDiskId(predefinedModelId('fp16'))).toBe(`${NETWORK_KATA1_B28C512NBT}_fp16_onnx`);
    expect(toDiskLookupIds(lookupIds(predefinedModelId('fp16'), []))).toContain(
      'katago-latest-fp16'
    );
  });

  test('rewrites stored predefined metadata onto the canonical id', () => {
    const { rows, changed } = canonicalizeStoredLibrary([
      {
        id: 'katago-latest-fp16',
        name: NETWORK_KATA1_B28C512NBT,
        displayName: 'KataGo',
        description: '',
        hash: 'abc',
      },
    ]);
    expect(changed).toBe(true);
    expect(rows).toEqual([
      {
        id: predefinedModelId('fp16'),
        name: NETWORK_KATA1_B28C512NBT,
        displayName: 'KataGo',
        description: '',
        hash: 'abc',
      },
    ]);
  });
});

describe('user upload model ids', () => {
  test('the canonical id is the file hash', () => {
    expect(
      canonicalId({
        id: USER_HASH,
        name: 'net-a',
        displayName: 'net-a',
        isUserModel: true,
        hash: USER_HASH,
      })
    ).toBe(USER_HASH);
  });

  test('rewrites hashed user metadata onto the hash and keeps metadata with no hash', () => {
    const hashed = canonicalizeStoredLibrary([
      {
        id: `net-a-${USER_HASH.slice(0, 12)}`,
        name: 'net-a',
        displayName: 'net-a',
        description: '',
        isUserModel: true,
        hash: USER_HASH,
      },
    ]);
    expect(hashed.changed).toBe(true);
    expect(hashed.rows[0]?.id).toBe(USER_HASH);

    const unhashed = canonicalizeStoredLibrary([
      {
        id: 'orphan-cache',
        name: 'orphan-cache',
        displayName: 'orphan-cache',
        description: '',
        isUserModel: true,
      },
    ]);
    expect(unhashed.changed).toBe(false);
    expect(unhashed.rows[0]?.id).toBe('orphan-cache');
  });

  test('maps a previous user-upload selection onto the hash', () => {
    const rows = [
      {
        id: USER_HASH,
        name: 'net-a',
        displayName: 'net-a',
        description: '',
        isUserModel: true,
        hash: USER_HASH,
      },
    ];
    expect(canonicalId(`net-a-${USER_HASH.slice(0, 12)}`, rows)).toBe(USER_HASH);
  });

  test('looks up bytes under the hash and the previous storage id', () => {
    const meta = {
      id: USER_HASH,
      name: 'net-a',
      displayName: 'net-a',
      description: '',
      isUserModel: true,
      hash: USER_HASH,
    };
    expect(lookupIds(meta)).toEqual([USER_HASH, `net-a-${USER_HASH.slice(0, 12)}`]);
    expect(lookupIds(`net-a-${USER_HASH.slice(0, 12)}`, [meta])).toEqual([
      USER_HASH,
      `net-a-${USER_HASH.slice(0, 12)}`,
    ]);
    expect(toDiskLookupIds(lookupIds(meta))[0]).toBe(USER_HASH);
  });
});

describe('analysis model lookup', () => {
  test('a user upload is keyed by its hash, with older storage and filename mids as aliases', () => {
    const model = {
      id: USER_HASH,
      name: 'net-a',
      displayName: 'net-a',
      hash: USER_HASH,
      isUserModel: true,
    };
    expect(analysisModelLookupIds(model)).toEqual([
      USER_HASH,
      `net-a-${USER_HASH.slice(0, 12)}`,
      'net-a.onnx',
    ]);
    expect(legacyAnalysisModelIds(model)).toEqual([
      `net-a-${USER_HASH.slice(0, 12)}`,
      'net-a.onnx',
    ]);
  });

  test('a predefined file hash is not an analysis key', () => {
    expect(
      analysisModelLookupIds({
        id: predefinedModelId('fp16'),
        name: NETWORK_KATA1_B28C512NBT,
        quantization: 'fp16',
        hash: USER_HASH,
      })
    ).toEqual([predefinedModelId('fp16'), 'katago-latest-fp16', 'katago-strongest-fp16']);
  });

  test('does not drop a predefined mid when a custom upload shares that filename', () => {
    const model = {
      id: USER_HASH,
      name: NETWORK_KATA1_B28C512NBT,
      displayName: `${NETWORK_KATA1_B28C512NBT}.fp16`,
      quantization: 'fp16' as const,
      hash: USER_HASH,
      isUserModel: true,
    };
    expect(legacyAnalysisModelIds(model)).toEqual([
      `${NETWORK_KATA1_B28C512NBT}.fp16-${USER_HASH.slice(0, 12)}`,
    ]);
  });
});

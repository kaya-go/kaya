---
date: 2026-12-31
status: shipped
scope: ai/models, game-library
---

# Unify model ids

A model is named in three places: the model library (metadata, selected id,
IndexedDB bytes), analyses (`analyses.modelId` and SGF `KA` `mid`), and, on
desktop, the on-disk file stem. Those three strings did not have to agree,
so a reader could not go from one store to another with a single attribute.

## Formats before this change

| Place          | Predefined model                            | User model                                  |
| -------------- | ------------------------------------------- | ------------------------------------------- |
| Model library  | `katago-latest*`, `katago-strongest*`       | `{displayName}-{hash12}`                    |
| Analyses `mid` | `{network}.{fp32\|fp16\|uint8}.onnx`        | `{name}.{quant}.onnx` (the upload filename) |
| Disk model     | sanitized library id (`katago-latest-fp16`) | sanitized library id                        |

The two namespaces met only through `resolveAnalysisModelId`, which rebuilt
a filename from `name` and `quantization`. A predefined library id such as
`katago-latest` does not name a network or a precision. A user-model library
id is `{displayName}-{hash12}`: it carries the filename and only the first
12 characters of the digest. The user-model analysis `mid` is the upload
filename `{name}.{quant}.onnx`. The id followed the filename, so deleting
the model and uploading the same bytes under another name produced a new
id, and the analyses no longer matched.

## Unified formats

After this change one **model id** is the model library key, the analyses
`modelId`, and the `KA` `mid`:

| Kind             | Model id                                              |
| ---------------- | ----------------------------------------------------- |
| Predefined model | `{network}.{fp32\|fp16\|uint8}.onnx`                  |
| User model       | SHA-256 of the file, base64url, no padding (43 chars) |

A **disk id** is the model id with every character outside
`[a-zA-Z0-9-_]` folded to `_`, because a `.` is legal in a model id and
awkward as a file stem. The disk id is derived; it is not a second identity.

## Why unify

1. **One attribute links a model to its analyses.** Library metadata,
   selected id, stored bytes, `analyses` rows and `KA` `mid` all carry the
   same model id. Hydrate, save and model switch look up that string
   (and, during migration, its legacy aliases).

2. **The model id identifies the model itself.**
   - A predefined model is a fixed network at a fixed precision. The
     model id is `{network}.{fp32|fp16|uint8}.onnx`. `katago-latest`
     named a slot in the download list, not the weights.
   - A user model's filename is not identity. If `mid` follows the name,
     deleting the model and uploading the same bytes under another name
     orphans the analyses. SHA-256 of the bytes stays the same across
     that re-upload, and two uploads of the same file are one model.
   - A predefined ONNX uploaded as a user model gets the hash, so it no
     longer shares `name.quant.onnx` with the predefined row.

## Change

New downloads, new uploads, and newly written `mid` values use the
canonical model id. Existing data is migrated progressively: a reader
tries the canonical id, then legacy keys. Metadata and the selected id
are rewritten on library startup when the row can be mapped. Bytes, disk
files and `analyses` rows are not rewritten in bulk: leftover keys keep
working until a later write or delete drops them, and exported SGF /
leftover `KA` can still carry a legacy `mid`.

A later write does not always drop every alias. A web download writes the
canonical IndexedDB key and deletes leftover alias keys. An upload writes
the hash key and leaves any leftover `{displayName}-{hash12}` bytes in
place. A desktop download writes the canonical disk stem and deletes
leftover alias files. A save writes the canonical analysis key and drops
user-model alias rows.

A save never drops a predefined `mid` while cleaning user-model aliases:
uploading the predefined ONNX as a user model used to share that analysis.

### Model metadata

Startup rewrites each stored row's `id` to the canonical model id.
A predefined alias becomes `{network}.{quant}.onnx`. A user row with a
`hash` becomes that hash. A user row with no hash (disk recovery after
metadata was lost) keeps the disk id as its id. Two rows that map to the
same id collapse to the one that still has a hash. The selected id is
mapped the same way.

### Stored models (IndexedDB)

The `models` store is keyed by model id. Reads try the canonical id,
then legacy keys (`katago-latest*` / `katago-strongest*` for predefined
rows, `{displayName}-{hash12}` for user uploads). Web downloads and
uploads write the canonical id from the start. A desktop download does
not write this store. After a web download, leftover alias keys are
deleted. An upload does not delete those leftover keys.

### Disk models

Desktop files live at `<app_data>/models/<diskId>.onnx`. Reads try the
canonical disk id, then disk ids derived from legacy model ids. A new
download writes the canonical stem and deletes leftover alias files.
Files are not renamed in place.

### Analyses

`analyses.modelId` and `KA` `mid` are the model id. Predefined analysis
keys were already `{network}.{quant}.onnx`. User-model analysis keys were
the filename `{name}.{quant}.onnx`. Hydrate tries the canonical id, then
legacy keys: library aliases from the model lookup (`katago-latest*` /
`katago-strongest*` for a predefined model, `{displayName}-{hash12}` for
a user model), and the older user-model filename `mid`. A save writes the
canonical key and drops those alias rows, except a predefined `mid`.
Values with no `mid` still stay in `contents` until a save stores them
under the current model.

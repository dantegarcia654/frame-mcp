# Native image imports for FRAME Cloud

Fixes production packages whose original images were stored as context and rejected by the video-only importer. Keeps the existing `frame_import_production_footage` tool name for compatibility; its description now explicitly includes original images and promises bin-only import.

Changes:

- Read `asset-manifest.json` when no canonical `manifest.json` is present. Reject ambiguous manifests at the same level; canonical manifests retain priority.
- Recognize image artwork roles and image folders (`assets`, `images`, `artwork`, `graphics`); recognize `footage` alongside the existing editable/raw-footage folders. Explicit context and reference roles remain protected.
- Allow PNG, JPEG, WebP, GIF, BMP and TIFF through the production-media gate, validating matching signatures before the existing engine probes/imports them. Preserve the video header checks. This does not enable scripts, arbitrary files or remote URLs as media.
- Atomically upgrade old derived indexes when read. Preserve source bytes, archive, asset IDs and reference roles; never alter a project or its timeline during classification. If a newly discovered malformed fallback manifest cannot be indexed, retain the old readable index.
- Synchronize the runtime, package and lock versions at `1.7.0-hosted.20` (the base image contained `.19`, `.18` and `.15`, respectively).

The release is a small overlay on the exact deployed image digest. `apply.cjs` checks source hashes and known versions before changing files. `deploy.sh` checks the existing machine/image/volume before and after building, then checks health and automatically restores the prior image if health fails. It does not rewrite any user project or replace the mobile editor.

## Validation

Export the current hosted source, install its locked dependencies, and apply this directory to a matching copy. Run:

```sh
FRAME_HOSTED_SOURCE=/absolute/path/to/applied/source \
FRAME_IMAGE_PACKAGE=/absolute/path/to/founder-calendar-assets.zip \
node --test validation/images.test.js
```

The optional private package stays outside Git. Tests cover real package indexing, original PNG bytes, supported signatures, reference/context exclusion, account boundaries, legacy migration/restart, invalid fallback manifests, and the actual MCP-to-engine image import/deduplication with an unchanged scratch timeline. Tests create isolated stores and engines and never open a browser.

Base checkout smoke: `FRAME_CHROME=/nonexistent/frame-image-import-no-browser node test/smoke.js`. Browser-dependent text/effect checks are skipped so the suite cannot inspect or control a human browser. These unrelated checks are not evidence of hosted image-import behavior.

Deploy only after tests pass and after checking the intended current image. Run `bash deploy.sh` using the existing authorized Fly CLI session. Source hashes intentionally refuse unknown updates instead of overwriting concurrent work.

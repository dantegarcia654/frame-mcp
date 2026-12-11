# Prepared hosted schema integration

Agent-authored candidate only. No deployment or promotion is included.

The public studio branch and deployed hosted runtime have different histories. `hosted.patch` applies only the schema/validation/guidance changes to copies of the three deployed files pinned in `base-hashes.json`. It excludes unrelated playback code. The new shared `src/remote-schemas.js` must also be copied from this PR into the isolated candidate's `src/`.

The patch uses `legacyWorkflows: true` and `LEGACY_WORKFLOW_SCHEMA`: the inspected hosted engine supports assemble, cut_deadspace, caption_style, picture_style and effect, but not click_on_cuts. It passes actual configured upload limits into account setup instructions. Do not use the public workflow language to advertise unimplemented hosted steps.

In a fresh isolated candidate, verify source hashes, copy the shared module, and run `git apply --check` before applying the patch. Any hash mismatch requires investigation. Never apply it to a running release directory. Then inspect actual HTTP initialize/tools/list output, run the hosted engine/auth/job/upload regressions, and validate preview-to-download with disposable data. Production requires separate explicit approval.

The local validation applied this patch to the exact deployed source copies and exercised the patched module over HTTP with disposable state and stub services. It preserved all 41 tool names and verified setup/limits, annotations and schema validation. It did not execute a hosted render or create an account. See `docs/AURA-FINDINGS.md` for the evidence matrix, commands and remaining limitations.

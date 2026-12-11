# FRAME MCP Aura findings

Agent-authored investigation, December 10, 2026. No human review or Aura re-evaluation is implied. No deployment, promotion or merge was performed.

## Source and isolation

Repository: `dantegarcia654/frame-mcp`. Default branch `main` was `3f7c4f78aee59e30efc76dd693b54667c8e239d8`; it does not contain the affected remote studio. The isolated branch `codex/aura-schema-guidance` is based on studio PR #26, `feat/chatgpt-studio-workflows`, commit `1e9445a7fd468a7301bbb1e2239dbfe1ceb759f1`. The draft PR is stacked on that branch so its diff contains only these fixes.

Existing worktrees/PRs and active chats were checked. The other Aura chat prepared the task prompt only; no duplicate implementation was found. Existing local `launch/`, durable-render scratch work, and staged playback work were left untouched. No user project was edited. Tests use generated media and disposable roots/ports.

Production still reports `1.7.0-hosted.24`. Authenticated, read-only production `tools/list` returned 41 tools with 108 top-level input properties, 60 without descriptions. The saved test fixture contains only these tool definitions, not account content or credentials. The deployed `remote-studio.js` hash matches the hosted.24 release manifest: `165d59d9539cacc1d2888b7e92b861435bd8dd537715370b04222978c74f078e`.

## Findings matrix

| Reported issue | Verified evidence | Disposition and changed files | Verification |
| --- | --- | --- | --- |
| Ambiguous editing objects | Live schemas leave `frame_editor_action.request` and `frame_save_workflow.workflow` unrestricted. Engine accepts a finite action/operation/step language. | Explicit actions, operations, required fields, enums, units, examples, nonempty revision guards, styles, keyframes and catalog settings in `src/remote-schemas.js`; recursive validation in `src/remote-studio.js`; shared workflow validation in `src/workflows.js`. | Valid/invalid requests, legacy effect alias, unknown fields, persistence/version conflicts and refusal before engine calls; real HTTP `tools/list` tests. |
| Zero target metric | Recording/report show 0/100 and the outcome label “Get more videos exported.” Provider states tool calls/results are simulated; exact metric formula, threshold, context answers and evaluation trace are unavailable. | **Unresolved evaluation evidence gap.** No product root cause asserted. Diagnostic procedure below; workflow handoff clarified. | Local real OAuth → import → edit → preview → asynchronous export → signed download → decoded MP4 passes. This does not reconstruct the original evaluator run. |
| 60/108 undescribed inputs | Reproduced against live production definitions, not inferred from the report. | Generated local schemas: 0/95 top-level missing; prepared hosted schemas: 0/108 missing. Audit follows nested properties, alternatives, items and local schema references. `scripts/aura-schema-audit.mjs`, fixture and regression tests added. | Final audits: no missing property descriptions, unresolved references or unrestricted object schemas. Palette dictionaries retain typed color values; temporal/media constraints also remain engine-checked. |
| New-user setup missing | Hosted account source supports provisioning/authentication; no verified self-service signup route. Existing instructions only mention uploads. | `setupGuidance` distinguishes single-owner local OAuth from provisioned Cloud accounts. Hosted patch supplies current configured upload limits from `hosted-run.js`. No signup URL invented. | Patched deployed studio over local HTTP returns provisioning/connection steps and supplied limits; no operator-code instructions in hosted mode. Actual new-account provisioning/upload UI was not exercised. |
| Preview → MP4 unclear | Existing preview descriptions do not consistently state the next export step. | Shared journey and preview/studio descriptions explain approval or explicit export request → `frame_render_start` → poll same `job_id` → completed download; report failures and link expiry. | Existing preview and real captioned MP4 export/download tests pass. |
| Resuming existing projects unclear | Old main instruction sequence always creates a project. | Instructions and `frame_list_projects` description explicitly choose an existing ID, read state, and preserve it for revisions. | Initialization guidance regression and real project-state/edit/stale-revision/undo tests pass. |
| Skills vs workflows confusing | Instruction/media packages and executable JSON sequences overlap because saving generates a skill package. | Discovery descriptions and workflow titles distinguish the two; document why one saved sequence can appear in both lists. | Existing package persistence, version-pinned skill reads and workflow execution tests pass. Hosted engine predates `click_on_cuts`; hosted schemas explicitly exclude it. |
| Destructive annotations | Cancellation stops active jobs; terminal jobs are unchanged on repeated cancellation. Trim/delete/pacing/fit/undo/redo/workflow runs can remove current timeline content, even when undoable. | Conservative truthful destructive hints; cancellation is not read-only and is idempotent. External Drive imports are marked open-world. Reversible timeline removals remain marked destructive. Hosted integration in `launch/aura/hosted.patch`. | Cancellation implementation inspected; generated hosted annotation regression and HTTP schema checks pass. Actual live cancellation was not executed. |
| Tool-list size | 41 tools confirmed. Captured original serialized definitions occupy 28,925 bytes; the report's approximate 6,259-token measurement cannot be reproduced without its tokenizer/serialization. | No tools removed. Reusable schemas use local `$defs`. Full explicit request languages increase prepared hosted definitions to 132,616 bytes; payload reduction is not claimed. | Audit emits byte counts, not guessed token counts. Host acceptance of refreshed schemas remains unverified. |

## Hosted integration boundary

`src/remote-studio.js` on the public studio branch is not the deployed hosted server. The focused public changes alone do not fix production. `launch/aura/hosted.patch` contains only three deployed-source changes: schema/validation/guidance integration, legacy workflow validation, and configured upload-limit guidance. Copy the new `src/remote-schemas.js` alongside it when preparing an isolated hosted candidate. `launch/aura/base-hashes.json` pins all three original deployed files.

The patch was dry-run applied to copies of the exact deployed files. The patched deployed module was then served locally with disposable state and stubbed services: all 41 original tool names remained, setup and supplied limits were present, cancellation annotations were explicit, and unsupported hosted workflow steps were rejected. No engine or production write was invoked in this check. It is not hosted export or mobile acceptance.

Before any future integration: verify the hashes against a fresh isolated candidate, copy the shared schema module, use `git apply --check` on the patch, apply only there, and run its hosted regression suites. Resolve any drift rather than applying offsets to a live runtime. This change includes no release command or approval to deploy.

## Compatibility

Tool names and top-level calling conventions remain stable. Public workflows keep their existing click step; the hosted adapter advertises only its older supported language. `effect` and legacy `type` aliases remain accepted. Read-back workflow `version` and `updatedAt` fields remain accepted; `expected_version` still controls optimistic updates.

Requests that relied on unknown keys, coerced numeric strings, invalid nested types, blank/malformed revisions, conflicting effect aliases or incomplete action shapes are now rejected before mutation. Clients should follow the advertised schema and reread current revisions/versions after conflicts. State-dependent source bounds, clip-kind checks, ordered times and measured-audio prerequisites remain enforced by the existing engine. Previously saved invalid/unsupported workflow data may require correction; no migration silently rewrites it.

## Zero-metric diagnostic procedure

1. Obtain the original evaluation ID, timestamp, metric formula/threshold, supplied company/context answers, model/version, tool-choice trace, simulated results and captured initialize/tools/list payloads. The recording and provider explanation do not expose those details.
2. Confirm the evaluated endpoint and account. Submission evidence identifies `https://frame-mcp-dante.fly.dev/mcp` and a dedicated empty evaluator account. Earlier connection evidence shows successful OAuth and 41-tool discovery after the allowlist fix. Do not reuse an owner's private account for diagnosis.
3. Compare the evaluator's schemas/instructions with the captured baseline fixture and exact release hashes. A successful connection score does not prove an export ran; this evaluator says it does not execute tools.
4. Reproduce the real journey in a disposable environment: authentication; ready upload/library import; new-project creation or existing-project resumption; edit; review preview; explicit final export; poll to a terminal job state; fetch the completed signed link; decode with ffprobe/ffmpeg. Preserve job errors, timestamps and output measurements. Existing `test/remote-studio.test.js` exercises real OAuth and media, not simulated export success.
5. Attribute failures to the earliest evidenced boundary: access/provisioning, upload readiness, schema/validation, editing prerequisites, render job, output retrieval, or evaluator simulation/instrumentation. Re-evaluate only after the changed endpoint is explicitly approved and deployed. Do not claim a score improvement from local tests.

## Validation

Commands run in the isolated checkout:

```sh
node --test test/remote-schemas.test.js test/project-events.test.js test/remote-auth.test.js test/remote-studio.test.js test/workflows.test.js test/studio-bootstrap.test.js
node test/smoke.js
node scripts/aura-schema-audit.mjs
node scripts/aura-schema-audit.mjs test/fixtures/aura-hosted-tools.json --hosted
node --check src/remote-schemas.js
node --check src/remote-studio.js
git diff --check
```

The full test command passed 30 tests, with the optional nested Playwright interaction test skipped because `FRAME_PLAYWRIGHT` was not enabled. Smoke passed 66 checks, including rendered caption pixels, effect redraws and actual MP4 output. The final schema refinement was followed by the full regression command; it does not change rendering code. Audits follow 2,915 local / 2,914 hosted property occurrences across expanded variants, with zero missing descriptions/references and zero unrestricted object shapes. These expanded counts are not comparable to the original 108 top-level inputs.

Rendering verification used a test-only CLI adapter under scratch `work/` that creates background targets solely in the allocator-owned Chrome process/profile, checks the ownership guard, runs the real renderer pages and closes only its own targets. No human window was inspected or controlled. The adapter is excluded from the PR. Before that adapter was available, a deliberate `FRAME_CHROME=/nonexistent` run passed 27 tests, failed the caption export for missing Chrome, and skipped one optional test; a no-browser smoke run also passed its available checks. The subsequent owned-browser runs replace that environment limitation for rendering, not for manual ChatGPT/mobile interaction.

Additional checks: authenticated live `tools/list` read; health identity read; hosted patch dry run; patched deployed-module HTTP schema/initialization check; syntax checks on all three patched hosted source copies. Production projects, hosted upload UI, live cancellation, mobile playback, refreshed ChatGPT schema acceptance and actual Aura re-evaluation remain unverified.

Included: schema module, remote boundary/workflow integration, required version pair, focused tests/credential-free schema fixture, CI test registration, audit command, pinned hosted patch and this report. Excluded: credentials, provider email contents, recording/screenshots, test media, scratch browser adapter, deployed/private full source, staged playback changes, unrelated working-tree changes and release/deployment artifacts.

# Hosted runtime

This is the reproducible, checksum-guarded source patch for the account-isolated hosted service. It applies to the immutable baseline image and preserves unrelated runtime code. The repository's root `src/` remains the older local runtime; deploying that tree over the hosted service would regress existing features. The baseline was exported from the deployed `1.7.0-hosted.20` image, and every unchanged source/UI/bin/skill file was compared with its deployed checksum. `PROVENANCE.json` records that baseline; `SOURCE.patch` is the reviewable diff, and `payload/` contains the new modules. `apply.cjs` verifies the baseline and every resulting source checksum before writing. Private accounts, media, credentials, snapshots and generated output are not included.

## Durable exports

Exports run in a separate process and private FRAME engine against an immutable queued snapshot. Interactive edits stay on the live engine. A single coordinator bounds export concurrency across accounts without serializing edits behind encoding.

The worker verifies source checksums, saves validated five-second picture windows, mixes audio once, fully decodes the final MP4, records its checksum and publishes the result. Checkpoints survive process/gateway restarts. A unique worker lease lets recovery stop an identified orphan without touching another process. Valid completed outputs are recovered without re-encoding. Completed exports are recorded through the live engine's operation queue; the worker never overwrites the live project JSON.

Unchanged exports are deduplicated even when unrelated footage is imported. Referenced-media checksums and renderer/settings determine reusable picture windows. A changed position/size invalidates the affected windows. The shared per-account segment cache is capped at 512 MiB; completed jobs release private engine caches/checkpoints after their final artifact is validated.

The final encoder now uses `veryfast` at the existing CRF 18, dimensions and frame rate. `FRAME_EXPORT_PRESET=medium` restores the previous encoder setting. Both settings were compared twice on a ten-second private reference section: medium 46.46–48.19 seconds, veryfast 6.04–6.06 seconds. Full-frame SSIM versus the previous encode was 0.991567; the overlay region was 0.997266 and was inspected visually. This is a measured local fixture comparison, not a production p95 guarantee. A full 46.605-second local worker export completed in 36.2 seconds in one run and 128.4 seconds in a later cold run under different local load; both outputs had the same checksum and passed decoding. These samples do not establish p95 latency.

MCP export status and the editor expose stage, percentage, completed windows, heartbeat, elapsed time, queue position and Linux CPU steal when available. `frame_render_cancel` cancels only its export. A watchdog requires advancing encoded frames/output timestamps; repeating status bytes cannot mask a frozen encoder. No ETA is invented.

Routine trims, resize/position changes and undo update the live source-based preview. They do not submit an export. Export requires the explicit Render action or `frame_render_start`.

## Tests and benchmarks

```sh
node launch/frame-cloud-durable-render/apply.cjs /absolute/exported-runtime
cp launch/frame-cloud-durable-render/validation/render-jobs.test.mjs /absolute/exported-runtime/test/
npm ci --ignore-scripts --prefix /absolute/exported-runtime
node --test /absolute/exported-runtime/test/render-jobs.test.mjs
FRAME_HOSTED_SOURCE=/absolute/exported-runtime FRAME_CHROME=/nonexistent/frame-durable-export-smoke node test/smoke.js
```

Tests generate synthetic media in private temporary folders. They cover immutable snapshots, deduplication, cancellation, graceful and hard gateway restart, ownership of orphan workers, deployment gating, corruption recovery, cross-export reuse/invalidation, the nonadvancing encoder watchdog, actual FRAME rendering alongside a live edit, and the MCP preview/export boundary. Browser-dependent checks are deliberately skipped when Chrome is disabled; that skip does not establish caption/effect rendering acceptance.

An authorized snapshot can be benchmarked explicitly without changing a live project:

```sh
FRAME_EXPORT_PRESET=veryfast node /absolute/exported-runtime/scripts/benchmark.mjs project.json work/benchmark
```

The caller must provide accessible source paths. Benchmark outputs are private and must not be committed. Record source/renderer identity, stage times, queue wait, CPU steal, memory and output quality when comparing machines. Shared CPU starvation cannot be eliminated by an encoder setting; any change to paid CPU allocation needs separate approval.

## Deployment

From the repository root, `python3 launch/frame-cloud-durable-render/deploy.py` builds the pinned image, checks for a concurrent release, acquires the persistent deployment drain, and waits for active workers to checkpoint and stop. The drain and scheduler share an atomic startup gate. New submissions wait safely until the new service is healthy and the lease is released. The image update preserves the persistent volume and existing CPU/memory allocation. A failed health check restores the pinned prior image; snapshots/checkpoints remain on disk.

The first installation over `.20` can only wait for legacy jobs to finish because the old service does not understand drain leases. It refuses to proceed while those jobs report working. Subsequent deployments use the new shared startup gate and pause/resume protocol. Normal deployments must use this script; a forced Fly machine replacement can still kill processes, but new jobs recover from their durable snapshots/checkpoints.

Completed exports use the same signed, account-bound download routes. No public administration endpoint, new credential or new billing resource is introduced.

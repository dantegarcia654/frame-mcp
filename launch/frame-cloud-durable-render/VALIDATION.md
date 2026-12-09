# Validation

Implementation and validation prepared by Codex. Human review has not occurred.

## Local checks

- 13 export tests pass: immutable snapshots; duplicate reuse; queue limits; credential isolation; cancellation; graceful and hard gateway restart; safe orphan ownership; deployment startup gate and abandoned-lock recovery; verified-window recovery/corruption repair; cross-export window reuse/invalidation; watchdog behavior; actual FRAME rendering during an edit; MCP preview/export separation; and idempotent live render history/events.
- The repository smoke entry point passes with an isolated scratch engine and the reconstructed hosted runtime. Chrome-dependent drawing checks are skipped when Chrome is disabled. This is not evidence of fresh caption/effect drawing through a browser.
- Reconstructing the runtime from the pinned baseline and applying this package produces the target source checksums. The build verifies every baseline/output checksum before writing and passes JavaScript syntax checks.
- A private 10-second reference section was encoded twice per main preset: medium 46.46–48.19 seconds; veryfast 6.04–6.06 seconds. Frame rate, resolution, CRF 18 and the editorial timeline were unchanged. SSIM against the prior encode was 0.991567 overall and 0.997266 over the overlay region; the region was visually inspected for readable text.
- Full 46.605-second local worker exports completed in 36.2 and 128.4 seconds under different local load. The resulting MP4 checksums were identical. Sources were checksum-verified and the worker fully decoded the output. These samples do not establish a production p95 guarantee.

## Production gate

The guarded deployment and live recovery/performance canaries must be recorded here before claiming production acceptance. CPU/memory allocation and the existing persistent volume must remain unchanged. The first deployment waits for legacy exports, because the previous service cannot honor a drain lease.

Private footage, job snapshots, account identifiers and signed media links are excluded from this public package.

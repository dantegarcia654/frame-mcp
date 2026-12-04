# FRAME assembly experiment

Issue #27 prototypes three workers assembling a rough cut from an existing footage index. It is available on the experimental branch when `FRAME_ASSEMBLY_EXPERIMENT=1` is set for the daemon and MCP bridge. The normal `frame_swarm` tool remains available. [Issue #27](https://github.com/dantegarcia654/frame-mcp/issues/27)

## Run with authorized footage

1. Start an isolated FRAME instance with the flag and an empty V1 timeline. Open its window with `frame_start`. Import the indexed footage with `frame_import`, or open an authorized copy of an existing indexed project with an empty V1.
2. Convert the index and approved editing choices to a version 1 manifest. Give the Director three ordered sequences, and list ranked source windows for each timed slot. Use the imported project’s asset IDs and source times in seconds. Keep the manifest and source files in the authorized environment. Use identical footage, import order and manifest on separate projects for `single` and `parallel`.
3. Call `frame_assemble` with a stable `run_id` and the complete manifest. Use `action: "status"` to read progress. To rehearse recovery, pass `max_sequences: 1`, restart the daemon with the same data directory, then call again with the same `run_id`. After a manual V1 change, restore the expected timeline before resuming the run.
4. Use `frame_render` for the export and compare frames at matching playhead times in the mounted browser and the exported file. Capture the screen when measuring the first visible edit. The tool’s `firstEditMs` and `roughCutMs` measure the daemon’s first and last commit, respectively.

Example arguments using three previously imported video assets.

```json
{
  "run_id": "rehearsal-parallel",
  "mode": "parallel",
  "manifest": {
    "version": 1,
    "muted": true,
    "sequences": [
      { "id": "intro", "slots": [
        { "id": "open", "seconds": 1, "candidates": [{ "asset": "a1", "in": 0, "score": 0.9 }] }
      ] },
      { "id": "show", "transition": "fade-in", "slots": [
        { "id": "action", "seconds": 1, "candidates": [
          { "asset": "a1", "in": 1, "score": 0.9 },
          { "asset": "a2", "in": 0, "score": 0.8 }
        ] }
      ] },
      { "id": "result", "slots": [
        { "id": "payoff", "seconds": 1, "candidates": [{ "asset": "a3", "in": 0, "score": 0.9 }] }
      ] }
    ]
  }
}
```

The Director turns the manifest into sequence boundaries, timing, and transition constraints. Each worker ranks the indexed choices for its sequence and receives the previous sequence's exit shot. It selects windows that favor a source change and avoids repeating an overlapping source window when an alternative exists. It replies with versioned timeline operations and the boundary details for the following worker. `single` uses the same rules serially. If a local worker exits or fails to respond within five seconds, the rest of the run uses the serial path.

FRAME checks the proposal ID, dependency, source bounds, and revision of V1 before staging each sequence through the native editor. Clips and their proposal receipts land in one atomic project write. An exact replay returns the existing result. Reusing a proposal ID with different edits is a conflict. The live window gets the committed sequence through its existing event stream.

## Measured rehearsal

One mounted Chromium run in each mode used the same generated footage and indexed manifest to fill three one-second slots. Timings exclude footage import, indexing, and export.

| Measurement | Single | Parallel |
| --- | ---: | ---: |
| First timeline clip visible | 32 ms | 68 ms |
| First media frame painted | 53 ms | 87 ms |
| Rough cut tool response | 11 ms | 51 ms |
| Daemon first / final commit | 4 / 6 ms | 41 / 45 ms |
| Rough cut | 3 × 1 s | 3 × 1 s |
| Seams / consecutive same source / timing errors | 2 / 0 / 0 | 2 / 0 / 0 |
| Conflicts | 0 | 0 |
| Assembly inference calls / cost | 0 / $0 | 0 / $0 |
| Preview canvas remounts | 0 | 0 |
| Matching preview and export color samples | 3 / 3 | 3 / 3 |

The two arms produced identical selections and timing. The color samples cover one rendered frame per shot and the continuity counters capture source repetition and gaps or overlaps. These checks leave editorial continuity, dialogue, and full playback quality to review on real footage. Parallel startup added overhead on this small, pre-indexed workload. The timings are a single paired rehearsal.

`node test/assembly-experiment.js` independently exercises both modes, native preview and export samples, the versioned replay contract, interruption and restart, a worker timeout, and conflict with a human edit. The Vexo benchmark and its first-run recording require access to the authorized indexed footage and editing manifest, which were unavailable in the test environment.

## Durable Actors decision

The named candidate resolves to TerseAI’s public Durable Actors repository. Its MIT license and TypeScript API were reviewed at commit `d44ff4d7a6b0235be900896b09e066a526c32465`. The API offers serialized per-actor calls, explicit assignment of persisted fields, transactions, and generated clients. Its TypeScript runtime requires Bun. Self-hosting the distributed runtime brings separate infrastructure, while the experiment’s receipts and edits already share a single atomic write in FRAME. The upstream demo referenced by the issue still requires confirmation. [Upstream license](https://github.com/TerseAI/durable-actors/blob/d44ff4d7a6b0235be900896b09e066a526c32465/LICENSE.md) · [TypeScript API](https://github.com/TerseAI/durable-actors/blob/d44ff4d7a6b0235be900896b09e066a526c32465/docs/reference/typescript-guide.md) · [Self-hosting](https://github.com/TerseAI/durable-actors/blob/d44ff4d7a6b0235be900896b09e066a526c32465/docs/self-hosting.md)

Keep the local serial baseline for this workload. Test a Durable Actors mailbox once authorized Vexo footage is available and a distributed worker workload demonstrates a need for cross-process messaging or recovery. FRAME should still validate and commit the timeline in that trial.

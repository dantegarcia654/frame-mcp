# Private ChatGPT validation

Codex performed this test on December 8, 2026 against prototype commit `d103368d0c02d9b0cce51733f99c0215ca481af3`. The host was authenticated ChatGPT web in desktop Chrome, using a private custom MCP plugin and Secure MCP Tunnel. This is native ChatGPT-host evidence, distinct from the repository's demo host. It is not a test of the native macOS or phone apps.

## Observed results

| Check | Evidence |
| --- | --- |
| Private connection | A separate validation tunnel was associated with the target workspace. ChatGPT discovered and installed the private plugin. The tunnel's live health and readiness endpoints returned HTTP 200. |
| Native editor | Open plugin launched the global FRAME app route. A fresh chat also opened the inline editor through the model. Both showed the existing generated-media project. |
| Model edit | An agent-authored prompt asked ChatGPT to inspect, then remove exactly one second from the first clip's end. Project `p_o4ksj9` advanced from version 5 to 6, and duration changed from 8 to 7 seconds. Clip `c_r9zvp4` retained its identity and its source out point became 7. |
| Mounted preview | Diagnostic references in the native iframe showed the same canvas and video elements before and after the model edit. The playhead remained at 2 seconds. The video subsequently reached readyState 4 at source time 2. |
| Manual edit | Using the native editor's clip selection, playhead slider and Split at playhead button split the clip at 2.5 seconds. The saved project advanced to version 7 with clips `c_r9zvp4` and `c_ivjz34`, spanning source ranges 0–2.5 and 2.5–7 seconds. |
| Context synchronization | Without being told the operation, and explicitly asked not to call tools, ChatGPT reported the split at 2.5 seconds, version 7, two clips and seven-second total duration from current app context. |
| Fresh conversation | A new chat explicitly selected the validation plugin, inspected the project and opened its editor. It recovered the same project ID, version, clip IDs, source boundaries and manual edit. |
| Playback and display mode | The inline native editor played past 0.75 seconds. Its canvas pixel checksum changed, both video slots reached readyState 4, and the canvas remained mounted across fullscreen and back to inline. |

The local integration test also passed on this Mac: actual HTTP MCP edits, stale-write rejection, restart recovery, decoded frames, manual model context, 390px layout, and an FFmpeg export measured at 7 seconds. The core `node test/smoke.js` checks passed on this Mac. These local checks do not extend the native-host claims above.

## Reproduce

Follow [Connect to ChatGPT](README.md#connect-to-chatgpt) with an isolated, persistent FRAME data directory and generated or otherwise shareable footage. Keep the editing endpoint private. Expose only the adapter's read-only media routes through a separate HTTPS origin.

1. Open the private plugin and place the playhead at 2 seconds.
2. Ask ChatGPT to inspect, then trim exactly one second from the first clip's end. Confirm the saved state and visible timeline change, and compare the existing canvas/video references and playhead.
3. Select the clip in the editor, move to 2.5 seconds, and split using its button.
4. Ask what changed without naming the operation. First request an answer using app context without tools; then inspect the authoritative state separately.
5. In a fresh conversation, select the same plugin and ask it to inspect and open the project. Compare project and clip identities and source boundaries.
6. Play, pause, enter fullscreen and return to inline.
7. Repeat playback and a small trim in the target phone app. This step is still pending.

## Availability and limits

The initial terminal-owned services stopped between turns. The project remained on disk. The validation setup was moved to a dedicated per-user macOS launchd service which supervises the isolated daemon, adapter, read-only media gateway and private tunnel client. This is a local validation service; availability depends on the Mac and network.

The generated-media HTTPS origin is a temporary development tunnel. Its address changes after a full service restart. Reopen the editor using a fresh tool result after restart, and refresh plugin metadata if the host retains an earlier resource policy. A previously saved tool result may contain the previous media origin. Stable hosted media is a release requirement, not established by this test.

Screenshots, native conversation excerpts, measured state and local logs are retained in the owner's validation chat. The test prompts were authored by Codex. The manual split was executed by Codex through the editor controls, not by the owner.

Still unverified: phone apps, native macOS app, separately launched thread panel, representative creator footage, multi-user account routing, production authentication/storage, and directory approval or demand. Nothing was submitted to the directory.

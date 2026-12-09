# FRAME for ChatGPT

This prototype embeds FRAME's existing canvas preview and timeline in an MCP App. It exposes one existing FRAME project per adapter process. The model can inspect, trim either edge, or split a clip. The panel can scrub, play, select, trim the end, and split at the playhead.

## Marketplace opportunity

In the reported DevDay account, Sam Altman outlined a strategy to build the best AI models, build the best developer tools, and build a marketplace connecting businesses and customers. OpenAI’s public announcements substantiate the ecosystem direction. It introduced apps and the Apps SDK at DevDay, then opened app submissions and directory discovery. Its current plugin documentation describes review, publication, and discovery through name search and direct links. Whether OpenAI would approve, feature, or partner with FRAME remains open. [DevDay announcement](https://openai.com/index/introducing-apps-in-chatgpt/) · [App directory announcement](https://openai.com/index/developers-can-now-submit-apps-to-chatgpt/) · [Current publication and distribution docs](https://developers.openai.com/plugins/deploy/app-review#publication-and-distribution)

**FRAME’s opportunity** is to become the specialized video editing environment people can discover inside ChatGPT. A creator opens FRAME from a conversation, asks ChatGPT to make a cut, watches the existing timeline update, then makes a precise adjustment by hand. Both edits land in the same project. That is the workflow the prototype tests.

**Proposed directory copy**

> Edit video in ChatGPT with FRAME. Ask ChatGPT to trim or split a clip, preview the result on a live timeline, and adjust the cut by hand in the same project.

The core loop was verified in the native ChatGPT web host on December 8, 2026 using a private custom MCP connection: a model trim updated the mounted timeline, a manual split reached model context, and a fresh conversation recovered both edits. See [native validation evidence and limits](NATIVE-VALIDATION.md). Phone validation remains pending. Any directory submission would follow a separate review and publication process. [Connect and test](https://developers.openai.com/plugins/deploy/connect-chatgpt) · [Plugin review](https://developers.openai.com/plugins/deploy/app-review)

## Run the demo

From the repository root, with Node 22+ and FFmpeg (including libx264):

```sh
npm ci --prefix chatgpt
npm run --prefix chatgpt build
npm run --prefix chatgpt demo
```

Open [http://localhost:3000](http://localhost:3000). **Run MCP trim** sends a real Streamable HTTP MCP edit. Select a clip, scrub to a point inside it, then choose **Split at playhead** to edit by hand. Expand **Model context received by this demo host** to see the manual operation and new version. The browser host uses the official MCP Apps AppBridge and a real MCP client. Its button issues the same tool call a model would issue.

The launcher generates an eight-second motion test with FFmpeg, imports it through the existing FRAME daemon and places it on V1. It starts an isolated daemon on port 4792. Set `FRAME_PORT` and `FRAME_CHATGPT_PORT` for other ports. Set `FRAME_CHATGPT_ORIGIN` to the exact browser-facing origin if you change the adapter port or place it behind a proxy. For a repeatable demo across process restarts, supply a dedicated scratch `FRAME_HOME`; otherwise each launch gets a fresh temporary directory. The launcher uses the existing project in that directory on subsequent runs.

## Connect to ChatGPT

For the private prototype, run the adapter against an isolated daemon and use an authorized [Secure MCP Tunnel](https://developers.openai.com/api/docs/guides/secure-mcp-tunnels) to its `/mcp` endpoint. The tunnel carries MCP requests. Browser media also needs an HTTPS origin reachable from ChatGPT's iframe. Serve only the generated or otherwise shareable demo media to that iframe using the adapter's read-only `/media`, `/thumbs`, `/env`, `/track`, and `/matte` paths. Set that origin as `FRAME_CHATGPT_ORIGIN`; the UI resource advertises it in its CSP. Keep the adapter's MCP endpoint itself private. The owner-only Codex Cloud preview is for the local demo host.

To attach the adapter to an already-running isolated FRAME daemon, read the project ID from its `state.json`, then run:

```sh
FRAME_PORT=4792 FRAME_CHATGPT_PROJECT=p_example \
  FRAME_CHATGPT_ORIGIN=https://your-demo-media-origin.example npm run --prefix chatgpt start
```

In [ChatGPT Plugins](https://chatgpt.com/plugins), add a custom MCP server using the authorized tunnel. Select the installed plugin in a conversation and try:

1. “Open the FRAME editor and tell me the clip ID and duration.”
2. “Trim 1 second from the end of the first video clip.” Keep the editor open and check that its timeline changes without resetting the playhead.
3. Manually select the clip, scrub to 2.5 seconds, and click **Split at playhead**. Ask “What did I change by hand?”
4. In a fresh conversation, select the same plugin and ask “What is on the FRAME timeline now?” Verify the same project ID, split clips, and manual edit.
5. Open the editor from the global sidebar and a conversation panel. Repeat a trim on the target mobile client to confirm that host's behavior.

The prototype binds to loopback by default and uses a single project configured by the operator. It has no OAuth, account routing, or production storage configuration. Use an isolated project with shareable media. Keep the configured FRAME data directory and imported source files for cross-conversation reuse.

## Architecture

- `frame_open_editor` returns the MCP Apps resource with global and thread entrypoints. `frame_inspect` returns the current timeline and recent manual operations. `frame_edit_clip` applies one version-checked operation through `frame_edit`.
- The panel calls app-only tools for manual edits and polls for revisions every 1.5 seconds. It updates the existing player and timeline in place and sends the current summary through `ui/update-model-context` when the host advertises support. `frame_inspect` also reads the durable edit log, including from a new conversation.
- Both edit paths use FRAME's existing `applyRevision` and `applyOp`. The daemon checks the expected version and saves the project before publishing the change. A stale write, invalid operation, or engine no-op returns an error. Source footage stays read-only. FFmpeg rendering stays in FRAME.

## SDK and surface support

Checked December 8, 2026 against the [official Apps SDK](https://developers.openai.com/apps-sdk/), [TypeScript Extensions SDK](https://github.com/openai/mcp-extensions/tree/main/typescript), [Extensions surface matrix](https://github.com/openai/mcp-extensions/blob/main/docs/spec.md#platform-support), and public npm.

| Surface | Prototype and host status |
| --- | --- |
| Inline and fullscreen | Verified in ChatGPT web on desktop through a private MCP tunnel: decoded playback, trim updates without canvas/video remounts, and fullscreen round trip without a canvas remount. Native macOS, iOS and Android clients remain untested. |
| Global sidebar / thread panel | Both entrypoints are advertised. The global Open plugin route and conversation-inline editor were verified in ChatGPT web. A separately launched thread panel and client-specific sidebar behavior remain unverified. |
| Picture-in-picture | The legacy Apps SDK reference describes PiP. The current Extensions display-mode specification limits ChatGPT to inline and fullscreen, so the prototype does not advertise PiP. |
| Mobile | The timeline controls fit a 390 px Chromium viewport. Native iOS and Android, playback policy, and host layout still need device tests. The Extensions matrix describes Work web; classic ChatGPT surface parity is unverified. |
| Other capabilities | File entrypoints, uploads, project switching, advanced timeline tools and media export from the embedded panel are outside this prototype. The standard FRAME editor and renderer can still work on the project. |

There is no standalone public `@openai/apps-sdk` npm package. The documented MCP Apps combination uses `@modelcontextprotocol/sdk` 1.32.2, `@modelcontextprotocol/ext-apps` 1.7.5, and `@openai/mcp-extensions` 0.2.1. The npm registry also offers MCP Apps 2.0.4 and split MCP Server 2.5.0. OpenAI Extensions 0.2.1 declares the 1.x MCP Apps peer range, so this app uses the documented compatible line.

## Verification

```sh
npm run --prefix chatgpt build
npm run --prefix chatgpt test
node test/live-update.js
node test/smoke.js
```

The integration test uses Playwright's Chromium or the system Chromium. Set `FRAME_TEST_CHROMIUM` to override it. It verifies the SDK metadata, media range reads, an actual engine trim, preserved canvas and video identity and playhead, stale-write rejection, manual split and model context, fullscreen negotiation, narrow layout, an FFmpeg export checked with ffprobe, and recovery after a daemon restart with a new MCP client.

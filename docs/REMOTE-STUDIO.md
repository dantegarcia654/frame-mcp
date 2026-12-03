# FRAME remote studio preview

This branch keeps the existing FFmpeg timeline and adds an authenticated, single-tenant remote MCP entry point. It is not a public multi-tenant deployment.

## Run on a server

Requires Node 22+, FFmpeg and FFprobe, a dedicated writable data volume, and a private HTTPS reverse proxy for remote access. Do not publish the daemon's loopback port.

```sh
export FRAME_REMOTE_ROOT=/data/frame-studio
export FRAME_HOME=$FRAME_REMOTE_ROOT/engine
export FRAME_REMOTE_TOKEN="$(openssl rand -hex 32)"
export FRAME_NO_OPEN=1 FRAME_DECISIONS=off FRAME_PACE=0
node src/remote-studio.js
```

The default listener is 127.0.0.1:4777. For an isolated container use FRAME_REMOTE_HOST=0.0.0.0 behind an authenticated TLS proxy, with only the MCP/staging routes exposed. Configure the preview client's Authorization bearer header. Keep tokens out of model prompts and logs. No public ChatGPT OAuth integration or account registration is included.

Stage an authorized MP4 through the authenticated POST /media endpoint (64 MiB maximum), then use its media_id with frame_import_media. The real engine imports that file; no client-supplied path or URL is accepted. The model and app use explicit project IDs. The app presents the persisted timeline and can trim without a new model turn. Model preview thumbnails are resized to 256 pixels; the app receives a larger composited JPEG via metadata. Completed render jobs have an authenticated /exports/<job_id> download route. This is not yet a host attachment-picker or in-app MP4 download.

## Compatibility and boundaries

- Implements a small JSON-RPC/HTTP compatibility layer with modern discovery and per-request headers, plus legacy initialization; official SDK/client conformance testing is still required.
- Native MCP Apps metadata and UI lifecycle/direct tool calls; real host compatibility remains unverified.
- A versioned workflow is available as a resource, prompt, and tool; not the native MCP Skills extension.
- Async render jobs persist status and report interrupted jobs after restart; not the native Tasks extension, no running cancellation or multi-worker scheduler.
- Cursor-based event replay from PR #24; not native MCP Events push/webhooks.
- One trusted tenant per isolated server/data volume. No OAuth, quota, multi-tenant authorization, shared replica database, or automatic edits. No public exposure before security review.
- Run the focused tests, full engine smoke, actual authenticated remote client import/revision/preview/export, app host lifecycle, and interruption tests before promotion.

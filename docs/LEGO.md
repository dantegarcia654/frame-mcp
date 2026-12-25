# FRAME Lego-kit assembly (v0.1)

The live editing room is the **Lego Table**. The **Lego Pile** is the structured piece registry. A seven-bot crew places pieces as ordinary undoable ops.

## Table rules

- Each track has an owner lane: Cut (V1), Motion (V2+), Design (T tracks), Audio (A tracks). The Director may write any lane.
- Bots commit with `frame_propose`: stable `id`, `role`, `baseLaneRevisions`, optional `dependsOn`, and `ops`.
- An exact replay returns the original receipt. Reusing an id with different ops is a conflict.
- A stale lane revision is a conflict. Other lanes stay free, so Audio can commit while Cut is working.
- Human edits bump that lane and always win. Pause blocks every bot proposal.
- Placed clips keep `pieceId` and `agent` so the table traces back to the pile and the bot.

This is the production form of the proposal/revision/replay contract prototyped in PR #28, applied to every track rather than a three-sequence V1 experiment.

## Pile

`frame_pile` searches by type, colour, tone, duration, aspect, tags and remaining quantity. The Frame window has the same filters and a click-to-place action.

## Demo

```bash
npm run demo
```

That synthesizes a self-contained pile (no API keys), runs the crew, draft-exports with the segment cache, tweaks a title, and re-exports. The window also has **Run Multi-Bot Demo**.

## Render cache

Draft export (`veryfast`) splits the timeline on clip edges, hashes each window, and reuses unchanged segment encodes. A title or volume tweak re-renders only the windows that changed.

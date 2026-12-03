---
name: frame-video-editing
description: Edit real footage into a short-form video with FRAME — find takes in the footage library, build the cut on a real timeline, caption it, preview it, revise it and export an MP4. Use for any request to edit, cut, caption, trim or export video with FRAME.
license: MIT
---

# Editing video with FRAME

FRAME is a real editor running on the owner's computer. Every frame you look at and every MP4 you export is rendered from the actual timeline. Never describe a result you have not previewed.

## Before you cut

1. `frame_list_skills`: if the owner has a personal house-style skill (for example `sketch-to-demo`), read it with `frame_read_skill` and follow it over this one.
2. `frame_list_footage`: find the takes. Search by label or by words said in the take (`query`). Footage IDs are short hex strings. Only `importable: true` items can be used.
3. `frame_create_project` (vertical 9:16 unless asked otherwise), then `frame_import_footage` with the chosen footage IDs. Note the asset IDs it returns (a1, a2…) and each asset's duration and measured silences.
4. `frame_studio` once, so the owner can watch the edit and play the preview. It updates itself; do not reopen it after every change.

## Building the cut

- Put the main story on V1 in order with `frame_add_clip`, choosing `source_in`/`source_out` for the exact moment of each take. Clips placed without `start` append to the end of V1.
- Open with the strongest moment (the hook) within the first second. Keep shots short for short-form: most are 0.7–2.5 s.
- Never cut from a shot to another shot of the same angle. Alternate angles or files.
- For talking footage, `frame_cut_silences` (style `tight`) removes dead air. Do this before adding captions.
- Captions: `frame_add_text` per beat, white with a black outline (the default), sentence case, one short idea per caption. Captions must match what the footage shows or says; never invent numbers or features.
- End on the product or result working, not on a title card, unless the owner asks for one.

## Checking and revising

- `frame_preview` with 2–4 `times` to look at real composited frames (framing, caption placement, black frames).
- `frame_preview_video` gives a playable preview link of the current version (the studio plays it automatically).
- Apply the owner's revisions to the same project: `frame_trim_clip`, `frame_extend_clip`, `frame_slip_clip` (a different moment, same slot), `frame_move_clip`, `frame_split_clip`, `frame_update_text`, `frame_delete_clip`. `frame_undo` reverts the last change.
- After each revision, say exactly what changed (clip IDs and seconds).

## Export

- `frame_render_start` with `quality: "final"`, then poll `frame_render_status` until `completed`, and give the owner the `download_url` (a temporary link). Report the measured duration and size from the status, not an estimate.
- If the export fails, report the error as given and fix the cause before trying again.

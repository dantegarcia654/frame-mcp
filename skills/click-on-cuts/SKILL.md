---
name: click-on-cuts
description: Add a mouse click at each main-footage cut as an optional, undoable sound-design pass.
metadata:
  version: "1"
---
# /click_on_cuts

This is an optional sound-design workflow. Never apply it to a project merely because it exists.

Read the current project and its revision, then run `frame_run_workflow` with name `click_on_cuts`, project_id and expected_rev. Clicks align with contiguous V1 picture boundaries, not the first frame, ending edge, empty gaps, caption boundaries or overlay edits. The workflow uses actual post-edit boundaries, so it can follow pause removal in the same sequence.

The supplied sound is an original synthesized generic mouse click, not a recording of the owner's preferred mouse. It is installed into a durable FRAME audio pack when first used. It can be replaced with a saved audio-pack item using `sound: {pack, item}`; `volume` controls gain, `source_track` defaults to V1 and `track` defaults to A3.

Re-running synchronizes only clips tagged by this automation; it never deletes music or hand-placed audio. Each generated click is a normal editable audio clip. The placement batch supports undo. Report the real result, including when no matching cuts exist. Do not claim the audio was heard or creatively approved from technical checks alone.

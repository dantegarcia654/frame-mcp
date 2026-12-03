---
name: cut-deadspace
description: Assemble imported footage and remove measured dead space as one undoable editing sequence.
metadata:
  version: "1"
---
# /cut_deadspace

Use at the start of Dante's edits, after importing the desired footage. Read the current timeline and frame_list_workflows. Call frame_run_workflow with name cut_deadspace, project_id, and expected_rev. Assemble footage only when V1 is empty; preserve an existing cut. Tighten measured waveform pauses with natural, tight, or aggressive pacing. Do not infer silence from transcripts alone. Review speech edges and intentional beats; show the live editor and describe the measured result. The sequence is one undo step. If measurements are missing or the timeline changed, stop and report that rather than silently editing another project.

Personal variants can be saved with frame_save_workflow after the owner requests the preference. Keep the version and ordered JSON steps; never execute code from a saved skill. A fresh chat reads the current definitions from FRAME.

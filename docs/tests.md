# Manual Test Checklist (AuraTab Pro vNext+)

## Setup
- Load extension via Developer Mode.
- Open 2 windows with 10+ tabs each.
- Create at least 2 tab groups per window.

## S0 Sorting
- Activate tabs rapidly; ensure no flicker or endless reordering.
- Pin a group title with ^ or [PIN], verify it stays first.

## Safety Gates
- Play audio in one tab; verify no discard/close in any window.
- Focus input and type; verify tab not discarded.
- Simulate form changes; verify no discard/close.

## Ghost Tab
- Let a low-value tab discard, then reactivate; ensure it is not immediately discarded again (5min shield).

## Eviction
- In a mixed group, open a very different tab; confirm it can be evicted into Temp · Misc.

## Temp Group Decay
- Create Temp · Misc with 1 tab, wait 30min (or reduce constants) and verify it archives or merges.

## Archive
- Let a group sit idle beyond archive threshold; verify its tabs move to Archived group.

## RunLog + Undo
- Close action appears in RunLog; Undo restores tab and group.

## LLM Slow-Track
- Configure endpoint and key; verify slow tags appear in state (use logs or debug).

## Learning
- Perform Undo on a Close; ensure future behavior becomes more conservative (weights change).

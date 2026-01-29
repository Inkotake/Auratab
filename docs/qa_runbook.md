# QA Runbook

## Quick smoke
- Load extension
- Verify popup and options open
- Verify side panel shows RunLog

## Core governance
- Activate tabs: observe no oscillation
- Mark group with ^ prefix: stays first
- Force low-value tab idle: discard after threshold
- Reactivate discarded tab: verify 5 min shield

## Safety
- Audio in any window blocks discard/close globally
- Input focus, form dirty, and editing tags prevent discard/close

## Eviction/Archive
- Evict outlier into Temp · Misc
- Temp group decays after configured time
- Idle groups move to Archived

## LLM
- With endpoint set, slow-track tags appear
- With endpoint missing, slow-track does nothing

## Undo
- Undo close restores group and position, group frozen 10 min

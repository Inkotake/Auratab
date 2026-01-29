# AuraTab Pro vNext+ Detailed Task List (Claude-Ready)

This file expands `AuraTab_Pro_vNextPlus_Spec.md` into granular, executable tasks with concrete outputs.
Each task should end with the listed artifacts and acceptance checks.

## Conventions
- Use MV3: service worker, content script, options, popup, side panel.
- All DB tables must include windowId and versioned migrations.
- All actions must write RunLog with undoData.

## 0) Repo layout and build
- Create folder structure:
  - `src/background/` (service worker)
  - `src/content/` (content script)
  - `src/ui/options/`
  - `src/ui/popup/`
  - `src/ui/sidepanel/`
  - `src/common/` (types, constants, utils)
  - `src/storage/` (IDB)
  - `src/policy/` (scoring, gates, planner)
  - `src/executor/`
- Add minimal build pipeline or keep vanilla if no bundler.
- Artifacts:
  - `manifest.json`
  - `src/common/types.ts`
  - `src/common/constants.ts`
- Acceptance:
  - Extension loads in Edge/Chromium without errors.

## 1) Manifest + permissions
- Draft `manifest.json` with MV3 entries:
  - background.service_worker
  - content_scripts (matches all http/https)
  - action (popup)
  - options_page
  - side_panel
  - permissions: tabs, tabGroups, storage, scripting, sidePanel
  - host_permissions: <all_urls>
- Add icons placeholders.
- Acceptance:
  - side panel can be opened
  - content script loads on any tab

## 2) Type system and constants
- Define types:
  - Tag, TabState, GroupMeta, RunLogEntry, UserPref, Mode, Severity, PlanAction
- Define constants:
  - thresholds, mode defaults, TTLs, budgets, EMA alpha, recency half-life
- Add enums or string unions for tags.
- Artifacts:
  - `src/common/types.ts`
  - `src/common/constants.ts`
- Acceptance:
  - Types cover fields listed in the spec sections 3-4 and 14.

## 3) Storage layer (IndexedDB)
- Create IDB wrapper with versioned migrations.
- Implement tables:
  - TabStates (key: tabId)
  - GroupMeta (key: groupId)
  - RunLog (key: runId)
  - UserPref (key: fixed id or key)
- Add CRUD helpers with windowId scoping and index helpers (by windowId, groupId).
- Artifacts:
  - `src/storage/db.ts`
  - `src/storage/tabs.ts`
  - `src/storage/groups.ts`
  - `src/storage/runlog.ts`
  - `src/storage/prefs.ts`
- Acceptance:
  - can create/update/delete all entities
  - migration upgrades without data loss

## 4) Service worker bootstrap
- Create service worker entry:
  - initialize DB
  - load prefs
  - hydrate in-memory state cache from tabs/groups API
- Add global state:
  - per-window tab cache
  - per-window group cache
  - global audible set
- Artifacts:
  - `src/background/index.ts`
  - `src/background/state.ts`
- Acceptance:
  - on install/startup, caches are populated

## 5) Event listeners (tabs + groups)
- Register listeners:
  - tabs.onCreated/onRemoved/onUpdated/onActivated/onMoved
  - tabGroups.onCreated/onUpdated/onMoved/onRemoved
- Update cache + DB on each event.
- Update audible state when tabs become audible/inactive.
- Artifacts:
  - `src/background/listeners.ts`
- Acceptance:
  - caches and DB match actual browser state
  - windowId isolation preserved

## 6) Content script signals
- Implement content script to emit signals:
  - input focus TTL
  - form dirty TTL
  - ai active (textarea + aria-live)
  - video state (playing, duration, channel if possible)
  - basic metadata (title, h1, meta desc)
  - content L1 snippet (truncate)
- PostMessage to service worker on interval or events.
- Artifacts:
  - `src/content/index.ts`
  - `src/content/signal.ts`
- Acceptance:
  - signals are received and stored per tabId

## 7) Tag builder and state tagging
- Implement tag merging:
  - fast tags from heuristics
  - slow tags from LLM (later)
  - user/system tags
- Store tagsFast/tagsSlow in TabState.
- Artifacts:
  - `src/policy/tags.ts`
- Acceptance:
  - tags are merged with confidence and source preserved

## 8) Scoring engine
- Implement EMA updates (activateEMA/interactEMA).
- Compute Recency, Heat, Dwell, Return, Tag bonuses.
- Compute TabScore and GroupScore (TopK).
- Add noise penalty placeholder based on tags.
- Artifacts:
  - `src/policy/scoring.ts`
- Acceptance:
  - deterministic scores for fixed input snapshot

## 9) S0 sorting + atomic move
- Implement hysteresis gate and anchor detection.
- Implement atomic move builder (groups + tabs).
- Add move suspension flag to prevent event loops.
- Throttle per mode (0.8s-1.8s).
- Artifacts:
  - `src/policy/sort.ts`
  - `src/executor/move.ts`
- Acceptance:
  - no flicker; anchor groups stay at index 0

## 10) Safety gates
- Implement:
  - hard protect (audible, ai_active, risk.sensitive, pinned)
  - soft protect (input_focus, form_dirty, editing, reactivation_shield)
  - busy gate (rapid activations or typing)
  - global audible priority across windows
- Artifacts:
  - `src/policy/gates.ts`
- Acceptance:
  - protected tabs never discard/close
  - busy gate limits to S0 only

## 11) Lifecycle governance (S1/S2/S3/S4)
- Implement fold/collapse scheduling by mode.
- Implement outlier eviction + temp group decay.
- Implement discard queue with Ghost Tab shield:
  - reactivation grace period
  - shieldUntil and ShieldNoDiscardWindow
- Implement close after discard with max 36h cap.
- Artifacts:
  - `src/policy/lifecycle.ts`
- Acceptance:
  - no rapid re-discard loop after reactivation
  - close never exceeds 36h cap

## 12) PolicyEngine planner
- Implement PlanAction creation based on:
  - tags, gates, mode, budgets
  - per-window scope
- Ensure S0 uses sorter outputs; S1-S4 from policy.
- Artifacts:
  - `src/policy/planner.ts`
- Acceptance:
  - plans match spec rules; budgets enforced

## 13) Executor
- Execute actions with retries/backoff:
  - move, collapse, group, discard, close
- Write RunLog for each action with undoData.
- Artifacts:
  - `src/executor/index.ts`
  - `src/executor/actions.ts`
- Acceptance:
  - each action is logged with undo data

## 14) RunLog + undo/restore
- Define RunLog schema and serialization.
- Implement undo/restore for close:
  - recreate tab, move to index, regroup, restore group props
- Add frozenUntil after restore.
- Artifacts:
  - `src/executor/undo.ts`
  - `src/storage/runlog.ts`
- Acceptance:
  - close undo restores tab/group accurately

## 15) Side panel UI
- Build list view:
  - show batches, impact color, reasons
  - buttons for undo/restore
- Wire to background for actions.
- Artifacts:
  - `src/ui/sidepanel/index.html`
  - `src/ui/sidepanel/index.ts`
  - `src/ui/sidepanel/style.css`
- Acceptance:
  - can undo last batch successfully

## 16) Options + popup UI
- Options:
  - mode selector
  - thresholds and overrides
  - allowlist/blocklist
  - DeepSeek settings (key, frequency, batch size, cache TTL)
- Popup:
  - quick mode switch
  - pause/resume governance
- Artifacts:
  - `src/ui/options/*`
  - `src/ui/popup/*`
- Acceptance:
  - prefs persist and affect policy behavior

## 17) DeepSeek slow-track integration (stub then real)
- Stub:
  - interface for LLM request and response parsing
  - no network calls yet; local mock
- Real:
  - incremental input by contentHash
  - cache + rate limiting
  - confidence gating (conf < 0.7 blocks S2/S4)
- Artifacts:
  - `src/policy/slowtrack.ts`
  - `src/policy/llm.ts`
- Acceptance:
  - slow tags merge without blocking UI

## 18) Self-learning weights
- Track signals:
  - undo, restore, pin, user reorder
- Update tagWeights + modelVersion.
- Rollback if 7-day undo rate > 20%.
- Artifacts:
  - `src/policy/learning.ts`
- Acceptance:
  - weights update and rollback works

## 19) Failure handling
- Content script missing:
  - disable form/input gates
  - raise S4 thresholds
- tabs API failures:
  - log RunLog impact=Medium
  - exponential backoff
- Missing group:
  - rebuild only for auto/mixed groups
- Artifacts:
  - `src/policy/failures.ts`
- Acceptance:
  - safe degradation without data loss

## 20) Validation tests (manual scripts ok)
- Scenario tests by mode.
- Stress tests: 200+ tabs, multi-window.
- Safety tests: audible, editing, form dirty, ai active.
- Artifacts:
  - `docs/tests.md` or `tests/manual.md`
- Acceptance:
  - no false close/ discard on protected tabs

## 21) Release prep
- Privacy review for content capture.
- Permissions + data retention docs.
- Release notes.
- Artifacts:
  - `docs/privacy.md`
  - `docs/permissions.md`
  - `docs/release.md`

## Traceability to spec
- Sections 0-2: tasks 0-6
- Sections 3-6: tasks 2-8
- Section 7: task 9
- Sections 8-12: tasks 10-11
- Sections 13-15: tasks 14-18
- Sections 16-18: tasks 12-19
- Section 19: tasks 0-18

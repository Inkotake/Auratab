# AuraTab Pro vNext+ Privacy Notes

- Content script collects title, H1, a short text snippet, and interaction signals.
- No content is transmitted unless an LLM endpoint is configured by the user.
- All data is stored locally via IndexedDB and chrome.storage.

## Data Retention
- RunLog entries are stored locally; no network sync.
- Tab state is overwritten as activity occurs.

## Permissions
- tabs/tabGroups: required for governance actions.
- storage: preferences and RunLog.
- sidePanel: RunLog UI.
- alarms: scheduling fast/slow ticks.
- scripting/host permissions: content signal capture.

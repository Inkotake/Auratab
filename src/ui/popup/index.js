const enabledEl = document.getElementById("enabled");
const manualOnlyEl = document.getElementById("manualOnly");
const modeEl = document.getElementById("mode");
const statusEl = document.getElementById("status");
const runNowEl = document.getElementById("runNow");

async function load() {
  const res = await chrome.runtime.sendMessage({ type: "GET_PREFS" });
  if (!res?.prefs) return;
  enabledEl.checked = !!res.prefs.enabled;
  manualOnlyEl.checked = !!res.prefs.manualOnly;
  modeEl.value = res.prefs.mode || "normal";
}

async function save() {
  const prefs = { enabled: enabledEl.checked, manualOnly: manualOnlyEl.checked, mode: modeEl.value };
  const res = await chrome.runtime.sendMessage({ type: "SET_PREFS", prefs });
  if (res?.ok) {
    statusEl.textContent = "已保存";
    setTimeout(() => (statusEl.textContent = ""), 1000);
  }
}

document.getElementById("save").addEventListener("click", save);
document.getElementById("openOptions").addEventListener("click", () => {
  chrome.runtime.openOptionsPage();
});
runNowEl.addEventListener("click", async () => {
  const res = await chrome.runtime.sendMessage({ type: "RUN_POLICY_NOW" });
  if (res?.ok) {
    statusEl.textContent = "已执行";
    setTimeout(() => (statusEl.textContent = ""), 1000);
  }
});
load();

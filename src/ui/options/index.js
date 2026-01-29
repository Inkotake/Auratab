const enabledEl = document.getElementById("enabled");
const manualOnlyEl = document.getElementById("manualOnly");
const modeEl = document.getElementById("mode");
const llmLevelEl = document.getElementById("llmLevel");
const modeHintEl = document.getElementById("modeHint");
const allowInputEl = document.getElementById("allowInput");
const blockInputEl = document.getElementById("blockInput");
const allowListEl = document.getElementById("allowList");
const blockListEl = document.getElementById("blockList");
const allowAddEl = document.getElementById("allowAdd");
const blockAddEl = document.getElementById("blockAdd");
const overridesEl = document.getElementById("overrides");
const overrideListEl = document.getElementById("overrideList");
const overrideAddEl = document.getElementById("overrideAdd");
const llmProviderEl = document.getElementById("llmProvider");
const llmEndpointEl = document.getElementById("llmEndpoint");
const llmKeyEl = document.getElementById("llmKey");
const llmFrequencyEl = document.getElementById("llmFrequency");
const llmBatchEl = document.getElementById("llmBatch");
const llmCacheEl = document.getElementById("llmCache");
const llmTimeoutEl = document.getElementById("llmTimeout");
const llmBudgetHourEl = document.getElementById("llmBudgetHour");
const llmBudgetDayEl = document.getElementById("llmBudgetDay");
const llmTestEl = document.getElementById("llmTest");
const llmStatusEl = document.getElementById("llmStatus");
const statusEl = document.getElementById("status");

const MODE_HINTS = {
  peace: "最保守，不自动关闭",
  conservative: "慢速清理，安全优先",
  normal: "平衡模式",
  aggressive: "更积极，但仍有保护",
};

async function load() {
  const res = await chrome.runtime.sendMessage({ type: "GET_PREFS" });
  if (!res?.prefs) return;
  enabledEl.checked = !!res.prefs.enabled;
  manualOnlyEl.checked = !!res.prefs.manualOnly;
  modeEl.value = res.prefs.mode || "normal";
  llmLevelEl.value = res.prefs.llmLevel || "medium";
  renderPills(allowListEl, res.prefs.allowlist || []);
  renderPills(blockListEl, res.prefs.blocklist || []);
  renderOverrides(res.prefs.overrides || {});
  overridesEl.value = res.prefs.overrides ? JSON.stringify(res.prefs.overrides, null, 2) : "";
  llmProviderEl.value = res.prefs.llmSettings?.provider || "none";
  llmEndpointEl.value = res.prefs.llmSettings?.endpoint || "";
  llmKeyEl.value = res.prefs.llmSettings?.apiKey || "";
  llmFrequencyEl.value = res.prefs.llmSettings?.frequency || 10;
  llmBatchEl.value = res.prefs.llmSettings?.batchSize || 5;
  llmCacheEl.value = res.prefs.llmSettings?.cacheTtlMinutes || 60;
  llmTimeoutEl.value = res.prefs.llmSettings?.timeoutMs || 10000;
  llmBudgetHourEl.value = res.prefs.llmBudget?.hourly || 8000;
  llmBudgetDayEl.value = res.prefs.llmBudget?.daily || 30000;
  updateModeHint();
}

async function save() {
  const overrides = collectOverrides();
  const overridesText = overridesEl.value.trim();
  if (overridesText) {
    try {
      Object.assign(overrides, JSON.parse(overridesText));
    } catch (err) {
      statusEl.textContent = "高级 JSON 格式错误";
      return;
    }
  }
  const prefs = {
    enabled: enabledEl.checked,
    manualOnly: manualOnlyEl.checked,
    llmLevel: llmLevelEl.value,
    mode: modeEl.value,
    allowlist: readPills(allowListEl),
    blocklist: readPills(blockListEl),
    overrides,
    llmSettings: {
      provider: llmProviderEl.value,
      endpoint: llmEndpointEl.value.trim(),
      apiKey: llmKeyEl.value.trim(),
      frequency: Number(llmFrequencyEl.value) || 10,
      batchSize: Number(llmBatchEl.value) || 5,
      cacheTtlMinutes: Number(llmCacheEl.value) || 60,
      timeoutMs: Number(llmTimeoutEl.value) || 10000,
    },
    llmBudget: {
      hourly: Number(llmBudgetHourEl.value) || 8000,
      daily: Number(llmBudgetDayEl.value) || 30000,
    },
  };
  const res = await chrome.runtime.sendMessage({ type: "SET_PREFS", prefs });
  if (res?.ok) {
    statusEl.textContent = "已保存";
    setTimeout(() => (statusEl.textContent = ""), 1500);
  }
}

function updateModeHint() {
  modeHintEl.textContent = MODE_HINTS[modeEl.value] || "";
}

function renderPills(container, items) {
  container.innerHTML = "";
  items.forEach((item) => {
    const pill = document.createElement("div");
    pill.className = "pill";
    pill.innerHTML = `<span>${item}</span><button data-value="${item}">×</button>`;
    container.appendChild(pill);
  });
  container.querySelectorAll("button").forEach((btn) => {
    btn.addEventListener("click", () => {
      const value = btn.getAttribute("data-value");
      const next = items.filter((i) => i !== value);
      renderPills(container, next);
    });
  });
}

function readPills(container) {
  return Array.from(container.querySelectorAll("span")).map((s) => s.textContent);
}

function addToList(inputEl, container) {
  const value = inputEl.value.trim().toLowerCase();
  if (!value) return;
  const current = readPills(container);
  if (!current.includes(value)) current.push(value);
  renderPills(container, current);
  inputEl.value = "";
}

function renderOverrides(overrides) {
  overrideListEl.innerHTML = "";
  Object.entries(overrides).forEach(([key, val]) => {
    addOverrideRow(key, val);
  });
}

function addOverrideRow(tags = "", val = {}) {
  const row = document.createElement("div");
  row.className = "override-row";
  row.innerHTML = `
    <input class="ov-tags" placeholder="content.social+value.low" value="${tags}" />
    <input class="ov-discard" type="number" min="0" value="${val.discardAfterMinutes ?? ""}" />
    <input class="ov-close" type="number" min="0" value="${val.closeAfterDiscardMinutes ?? ""}" />
    <input class="ov-archive" type="number" min="0" value="${val.archiveAfterMinutes ?? ""}" />
    <button class="ghost ov-remove">删除</button>
  `;
  row.querySelector(".ov-remove").addEventListener("click", () => row.remove());
  overrideListEl.appendChild(row);
}

function collectOverrides() {
  const out = {};
  overrideListEl.querySelectorAll(".override-row").forEach((row) => {
    const tags = row.querySelector(".ov-tags").value.trim();
    if (!tags) return;
    const discardRaw = row.querySelector(".ov-discard").value;
    const closeRaw = row.querySelector(".ov-close").value;
    const archiveRaw = row.querySelector(".ov-archive").value;
    const discardAfterMinutes = discardRaw === "" ? NaN : Number(discardRaw);
    const closeAfterDiscardMinutes = closeRaw === "" ? NaN : Number(closeRaw);
    const archiveAfterMinutes = archiveRaw === "" ? NaN : Number(archiveRaw);
    out[tags] = {};
    if (!Number.isNaN(discardAfterMinutes)) out[tags].discardAfterMinutes = discardAfterMinutes;
    if (!Number.isNaN(closeAfterDiscardMinutes)) out[tags].closeAfterDiscardMinutes = closeAfterDiscardMinutes;
    if (!Number.isNaN(archiveAfterMinutes)) out[tags].archiveAfterMinutes = archiveAfterMinutes;
  });
  return out;
}

async function testLlm() {
  llmStatusEl.textContent = "测试中...";
  const settings = {
    provider: llmProviderEl.value,
    endpoint: llmEndpointEl.value.trim(),
    apiKey: llmKeyEl.value.trim(),
    frequency: Number(llmFrequencyEl.value) || 10,
    batchSize: Number(llmBatchEl.value) || 5,
    cacheTtlMinutes: Number(llmCacheEl.value) || 60,
    timeoutMs: Number(llmTimeoutEl.value) || 10000,
  };
  const res = await chrome.runtime.sendMessage({ type: "TEST_LLM", settings });
  if (res?.ok) {
    llmStatusEl.textContent = "连接成功";
  } else {
    llmStatusEl.textContent = `连接失败${res?.error ? ": " + res.error : ""}`;
  }
}

document.getElementById("save").addEventListener("click", save);
document.getElementById("reset").addEventListener("click", async () => {
  const res = await chrome.runtime.sendMessage({ type: "RESET_PREFS" });
  if (res?.ok) load();
});
allowInputEl.addEventListener("keydown", (e) => {
  if (e.key === "Enter") addToList(allowInputEl, allowListEl);
});
blockInputEl.addEventListener("keydown", (e) => {
  if (e.key === "Enter") addToList(blockInputEl, blockListEl);
});
modeEl.addEventListener("change", updateModeHint);
allowAddEl.addEventListener("click", () => addToList(allowInputEl, allowListEl));
blockAddEl.addEventListener("click", () => addToList(blockInputEl, blockListEl));
overrideAddEl.addEventListener("click", () => addOverrideRow());
llmTestEl.addEventListener("click", testLlm);
load();

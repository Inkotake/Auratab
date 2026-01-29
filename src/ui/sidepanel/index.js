const logEl = document.getElementById("log");

function formatTime(ts) {
  const d = new Date(ts);
  return d.toLocaleString();
}

async function load() {
  const res = await chrome.runtime.sendMessage({ type: "GET_RUNLOGS" });
  if (!res?.logs) return;
  logEl.innerHTML = "";
  if (!res.logs.length) {
    logEl.innerHTML = "<div class=\"empty\">暂无记录</div>";
    return;
  }
  res.logs.forEach((entry) => {
    const row = document.createElement("div");
    row.className = `entry impact-${entry.impact?.toLowerCase() || "low"}`;
    const tags = Array.isArray(entry.why?.tags) ? entry.why.tags.join(", ") : "";
    const target = entry.affected ? JSON.stringify(entry.affected) : "";
    const detail = JSON.stringify(entry.why || {}, null, 2);
    const summary = entry.why?.summary ? JSON.stringify(entry.why.summary) : "";
    row.innerHTML = `
      <div class="meta">
        <span>${formatTime(entry.timestamp)}</span>
        <span>${entry.actionType}</span>
        <span>${entry.severity || ""}</span>
      </div>
      <div class="why">${entry.why?.brief || ""}</div>
      ${summary ? `<div class="target">概要: ${summary}</div>` : ""}
      ${tags ? `<div class="tags">标签: ${tags}</div>` : ""}
      ${target ? `<div class="target">对象: ${target}</div>` : ""}
      <div class="actions">
        ${entry.actionType === "CLOSE_TAB" ? `<button data-id="${entry.runId}">撤销</button>` : ""}
      </div>
      <details class="detail">
        <summary>详情</summary>
        <pre>${detail}</pre>
      </details>
    `;
    logEl.appendChild(row);
  });

  logEl.querySelectorAll("button[data-id]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const runId = btn.getAttribute("data-id");
      await chrome.runtime.sendMessage({ type: "UNDO_RUNLOG", runId });
      load();
    });
  });
}

document.getElementById("refresh").addEventListener("click", load);
setInterval(load, 3000);
load();

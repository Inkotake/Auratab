const SIGNAL_STATE = {
  inputFocus: false,
  inputFocusAt: 0,
  formDirty: false,
  formDirtyAt: 0,
  aiActive: false,
  aiActiveAt: 0,
  videoPlaying: false,
  videoFound: false,
  editing: false,
  interactionAt: 0,
};

let debounceTimer = null;

function hashString(str) {
  let hash = 2166136261;
  for (let i = 0; i < str.length; i++) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16);
}

function getContentSnippet() {
  const text = document.body?.innerText || "";
  return text.replace(/\s+/g, " ").slice(0, 1200);
}

function sendSignal() {
  if (debounceTimer) clearTimeout(debounceTimer);
  debounceTimer = setTimeout(() => {
    const title = document.title || "";
    const h1 = document.querySelector("h1")?.innerText?.slice(0, 120) || "";
    const snippet = getContentSnippet();
    const contentHash = hashString([title, h1, snippet].join("|"));
    try {
      chrome.runtime.sendMessage({
        type: "CONTENT_SIGNAL",
        payload: {
          ...SIGNAL_STATE,
          title,
          h1,
          snippet,
          contentHash,
        },
      });
    } catch {
      // ignore when extension is reloading
    }
  }, 300);
}

function updateInputFocus(isFocused) {
  SIGNAL_STATE.inputFocus = isFocused;
  SIGNAL_STATE.inputFocusAt = Date.now();
  SIGNAL_STATE.interactionAt = Date.now();
  sendSignal();
}

function markFormDirty() {
  SIGNAL_STATE.formDirty = true;
  SIGNAL_STATE.formDirtyAt = Date.now();
  SIGNAL_STATE.interactionAt = Date.now();
  sendSignal();
}

function detectAiActive(e) {
  if (e && e.target && e.target.tagName === "TEXTAREA") {
    SIGNAL_STATE.aiActive = true;
    SIGNAL_STATE.aiActiveAt = Date.now();
    SIGNAL_STATE.interactionAt = Date.now();
    sendSignal();
  }
}

function scanVideo() {
  const video = document.querySelector("video");
  SIGNAL_STATE.videoFound = !!video;
  SIGNAL_STATE.videoPlaying = !!video && !video.paused;
  sendSignal();
}

document.addEventListener("focusin", (e) => {
  const target = e.target;
  if (!target) return;
  const tag = target.tagName;
  const isInput = tag === "INPUT" || tag === "TEXTAREA" || target.isContentEditable;
  updateInputFocus(isInput);
  if (isInput) SIGNAL_STATE.editing = true;
});

document.addEventListener("focusout", () => {
  SIGNAL_STATE.inputFocus = false;
  SIGNAL_STATE.inputFocusAt = Date.now();
  SIGNAL_STATE.editing = false;
  sendSignal();
});

document.addEventListener("input", (e) => {
  markFormDirty();
  detectAiActive(e);
});

document.addEventListener("change", () => {
  markFormDirty();
});

document.addEventListener("keydown", (e) => {
  SIGNAL_STATE.interactionAt = Date.now();
  detectAiActive(e);
});

setInterval(scanVideo, 5000);
scanVideo();

function normalizeEndpoint(settings) {
  let endpoint = settings.endpoint || "";
  if (!endpoint) return endpoint;
  endpoint = endpoint.replace(/\/+$/, "");
  if (settings.provider === "openai" || settings.provider === "deepseek") {
    if (!endpoint.includes("/chat/completions")) {
      if (endpoint.endsWith("/v1")) endpoint = `${endpoint}/chat/completions`;
      else endpoint = `${endpoint}/v1/chat/completions`;
    }
  }
  return endpoint;
}

function buildRequest(settings, payload) {
  const endpoint = normalizeEndpoint(settings);
  const provider = settings.provider || "custom";
  if (provider === "openai") {
    return {
      url: endpoint,
      headers: {
        "Content-Type": "application/json",
        ...(settings.apiKey ? { Authorization: `Bearer ${settings.apiKey}` } : {}),
      },
      body: JSON.stringify({
        model: settings.model || "gpt-4o-mini",
        response_format: { type: "json_object" },
        max_tokens: settings.maxTokens || 512,
        messages: [
          { role: "system", content: "You are a browser tab governance classifier. Output STRICT JSON only. Output valid json." },
          { role: "user", content: JSON.stringify(payload) },
        ],
      }),
      map: (json) => {
        const content = json?.choices?.[0]?.message?.content;
        try {
          return typeof content === "string" ? JSON.parse(content) : null;
        } catch {
          return null;
        }
      },
    };
  }

  if (provider === "deepseek") {
    return {
      url: endpoint,
      headers: {
        "Content-Type": "application/json",
        ...(settings.apiKey ? { Authorization: `Bearer ${settings.apiKey}` } : {}),
      },
      body: JSON.stringify({
        model: settings.model || "deepseek-chat",
        response_format: { type: "json_object" },
        max_tokens: settings.maxTokens || 512,
        messages: [
          { role: "system", content: "You are a browser tab governance classifier. Output STRICT JSON only. Output valid json." },
          { role: "user", content: JSON.stringify(payload) },
        ],
      }),
      map: (json) => {
        const content = json?.choices?.[0]?.message?.content;
        try {
          return typeof content === "string" ? JSON.parse(content) : null;
        } catch {
          return null;
        }
      },
    };
  }

  return {
    url: endpoint,
    headers: {
      "Content-Type": "application/json",
      ...(settings.apiKey ? { Authorization: `Bearer ${settings.apiKey}` } : {}),
    },
    body: JSON.stringify(payload),
    map: (json) => json,
  };
}

export async function callLlm(prefs, payload) {
  const settings = prefs.llmSettings || {};
  if (!settings.provider || settings.provider === "none") return null;
  if (!settings.endpoint) return null;

  const req = buildRequest(settings, payload);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), settings.timeoutMs || 10000);

  try {
    const res = await fetch(req.url, {
      method: "POST",
      headers: req.headers,
      body: req.body,
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const json = await res.json();
    return req.map(json);
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

function extractModelJson(settings, json) {
  if (!json || typeof json !== "object") return null;
  if (settings.provider === "openai" || settings.provider === "deepseek") {
    const content = json?.choices?.[0]?.message?.content;
    if (typeof content === "string") {
      const trimmed = content.trim();
      const fenced = trimmed.replace(/^```json\s*/i, "").replace(/```$/i, "").trim();
      try {
        return JSON.parse(fenced);
      } catch {
        const first = fenced.indexOf("{");
        const last = fenced.lastIndexOf("}");
        if (first >= 0 && last > first) {
          try {
            return JSON.parse(fenced.slice(first, last + 1));
          } catch {
            return null;
          }
        }
        return null;
      }
    }
  }
  return json;
}

export async function testLlmValidate(settings, payload) {
  if (!settings.provider || settings.provider === "none") return { ok: false, error: "provider=none" };
  if (!settings.endpoint) return { ok: false, error: "missing endpoint" };
  const req = buildRequest(settings, payload);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), settings.timeoutMs || 10000);
  try {
    const attempt = async (body) => {
      const res = await fetch(req.url, {
        method: "POST",
        headers: req.headers,
        body,
        signal: controller.signal,
      });
      if (!res.ok) return { ok: false, error: `http ${res.status}` };
      const json = await res.json().catch(() => null);
      const parsed = extractModelJson(settings, json);
      if (!parsed) return { ok: false, error: "model did not return valid JSON (enable json mode)" };
      const hasConfidence = typeof parsed.confidence === "number";
      const hasTags = Array.isArray(parsed.tags_add);
      if (!hasConfidence && !hasTags) return { ok: false, error: "missing confidence or tags_add" };
      return { ok: true };
    };

    const first = await attempt(req.body);
    if (first.ok) return first;
    if (settings.provider === "openai" || settings.provider === "deepseek") {
      const retryPayload = { ...payload, note: "Return valid json only." };
      const retryReq = buildRequest(settings, retryPayload);
      return attempt(retryReq.body);
    }
    return first;
  } catch (err) {
    return { ok: false, error: String(err?.message || err) };
  } finally {
    clearTimeout(timeout);
  }
}

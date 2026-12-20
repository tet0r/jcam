// Adapter used when the app is served by the self-hosted server (Docker / desktop).
// It offers the same small interface the app uses on claude.ai: db, user, assets, sample, downloads.

export async function detectSelfhost() {
  try {
    const r = await shFetch("api/health", { cache: "no-store" });
    if (!r.ok) return null;
    const j = await r.json();
    return j && j.selfhost ? j : null;
  } catch { return null; }
}

// Every API call carries X-JCAM: 1; the server refuses API calls without it (blocks cross-site requests).
export function shFetch(url, opts = {}) { return fetch(url, { ...opts, headers: { ...(opts.headers || {}), "X-JCAM": "1" } }); }

const enc = encodeURIComponent;
const rid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
const META = { fromCache: false, hasPendingWrites: false };

async function api(method, url, body) {
  const text = body ? JSON.stringify(body) : undefined;
  const go = keepalive => shFetch(url, { method, headers: body ? { "Content-Type": "application/json" } : {}, body: text, keepalive });
  // A small save finishes even if the page is closing. Browsers allow only 64 KB of those at once; past that they refuse, and it's sent the usual way.
  const r = method === "PUT" && text.length < 20000 ? await go(true).catch(() => go(false)) : await go(false);
  const j = await r.json().catch(() => ({}));
  if (r.status === 401 && j.code === "signin") { location.reload(); throw { code: "unauthenticated", message: "Signed out" }; } // the session ended: back to the sign-in screen
  if (!r.ok) throw { code: j.code || (r.status === 429 ? "rate_limited" : "unavailable"), message: j.message || "HTTP " + r.status };
  return j;
}

export function makeCaps(health) {
  const listeners = new Set();
  try {
    const es = new EventSource("api/events");
    es.onmessage = e => { let p; try { p = JSON.parse(e.data).path; } catch { return; } for (const l of listeners) if (p === "*" || l.match(p)) l.fire(); };
    // The server ends this when the session does (signed out in another tab, say): don't leave private pages on the screen.
    if (health.user) es.onerror = () => { if (es.readyState === 2) shFetch("api/health").then(r => r.json()).then(h => { if (h.accounts && !h.user) location.reload(); }, () => { }); };
  } catch { }
  const snapDoc = (id, j) => ({ id, exists: !!j.exists, data: () => j.data, metadata: META });

  function doc(p) {
    const ref = {
      id: p.split("/").pop(), path: p,
      get: async () => snapDoc(ref.id, await api("GET", "api/db/doc?path=" + enc(p))),
      set: d => api("PUT", "api/db/doc?path=" + enc(p), d),
      update: async d => { const cur = await api("GET", "api/db/doc?path=" + enc(p)); if (!cur.exists) throw { code: "invalid_argument", message: "missing" }; return api("PUT", "api/db/doc?path=" + enc(p), { ...cur.data, ...d }); },
      delete: () => api("DELETE", "api/db/doc?path=" + enc(p)),
      onSnapshot(next, err) {
        const l = { match: x => x === p, fire: () => ref.get().then(next, e => err && err(e)) };
        listeners.add(l); l.fire(); return () => listeners.delete(l);
      },
      collection: sub => col(p + "/" + sub)
    };
    return ref;
  }
  function col(p) {
    const depth = p.split("/").length + 1;
    const ref = {
      path: p,
      doc: id => doc(p + "/" + (id || rid())),
      add: async d => { const r = doc(p + "/" + rid()); await r.set(d); return r; },
      get: async () => {
        const arr = await api("GET", "api/db/col?path=" + enc(p));
        const docs = arr.map(x => snapDoc(x.id, { exists: true, data: x.data }));
        return { docs, size: docs.length, empty: !docs.length, metadata: META, docChanges: () => [] };
      },
      onSnapshot(next, err) {
        let t = null;
        const l = { match: x => x.startsWith(p + "/") && x.split("/").length === depth, fire: () => { clearTimeout(t); t = setTimeout(() => ref.get().then(next, e => err && err(e)), 60); } };
        listeners.add(l); l.fire(); return () => listeners.delete(l);
      }
    };
    return ref;
  }

  const blobToB64 = b => new Promise((ok, bad) => { const fr = new FileReader(); fr.onload = () => ok(String(fr.result).split(",")[1]); fr.onerror = bad; fr.readAsDataURL(b); });

  // Runs the tool loop in the page; the server only adds your key and forwards each request to your AI service.
  async function sample(input, opts = {}) {
    let messages;
    if (typeof input === "string") {
      const content = [];
      for (const img of opts.images || []) content.push({ type: "image", source: { type: "base64", media_type: img.type || "image/jpeg", data: await blobToB64(img) } });
      content.push({ type: "text", text: input });
      messages = [{ role: "user", content }];
    } else messages = input.map(m => ({ role: m.role, content: m.content }));
    const tools = (opts.tools || []).map(t => ({ name: t.name, description: t.description, input_schema: t.inputSchema || { type: "object", properties: {} } }));
    for (let turn = 0; turn < 10; turn++) {
      const r = await shFetch("api/ai/chat", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ messages, tools }), signal: opts.signal });
      const msg = await r.json().catch(() => ({}));
      if (!r.ok) throw { code: msg.code || "unavailable", message: msg.message || "HTTP " + r.status };
      if (msg.stop_reason === "refusal") throw { code: "refused", message: `${health.aiUse ? health.aiUse.name : "The AI"} declined this request.` };
      const text = (msg.content || []).filter(b => b.type === "text").map(b => b.text).join("");
      if (opts.onText && text) opts.onText({ text, delta: text });
      if (msg.stop_reason === "tool_use" || msg.stop_reason === "pause_turn") {
        messages.push({ role: "assistant", content: msg.content }); // keep every block, thinking included
        if (msg.stop_reason === "pause_turn") continue;
        const results = [];
        for (const b of msg.content.filter(b => b.type === "tool_use")) {
          const tool = (opts.tools || []).find(t => t.name === b.name);
          try { const out = tool ? await tool.execute(b.input || {}) : { error: "unknown tool" }; results.push({ type: "tool_result", tool_use_id: b.id, content: JSON.stringify(out) }); }
          catch (e) { results.push({ type: "tool_result", tool_use_id: b.id, content: String(e && e.message || e), is_error: true }); }
        }
        messages.push({ role: "user", content: results });
        continue;
      }
      return { text, truncated: msg.stop_reason === "max_tokens" };
    }
    throw { code: "unavailable", message: "Too many tool steps" };
  }
  sample.json = async (input, opts) => {
    const r = await sample(typeof input === "string" ? input + "\n\nRespond with a single JSON object and nothing else." : input, opts);
    const m = r.text.match(/\{[\s\S]*\}/);
    if (!m) throw { code: "invalid_argument", message: "No JSON in reply" };
    return JSON.parse(m[0]);
  };
  sample.limits = async () => ({ images: true });

  return {
    db: { doc, collection: col },
    // With accounts each person has their own id (the first admin keeps "local", which holds the data from before accounts); only admins change shared content.
    user: health.user
      ? { id: async () => health.user.id, canEdit: async () => health.user.role === "admin", isOwner: async () => health.user.role === "admin", can: async () => health.user.role === "admin" }
      : { id: async () => "local", canEdit: async () => true, isOwner: async () => true, can: async () => true },
    assets: {
      upload: async (blob, opts = {}) => { // opts.private: kept as the uploader's own file, even for an admin
        const r = await shFetch("api/assets", { method: "POST", headers: { "Content-Type": blob.type || "application/octet-stream", "X-Filename": enc(blob.name || ""), ...(opts.private ? { "X-JCAM-Private": "1" } : {}) }, body: blob });
        if (!r.ok) { const j = await r.json().catch(() => ({})); throw { code: j.code || "unavailable", message: j.message || "Upload failed" }; }
        return r.json();
      },
      delete: id => api("DELETE", "api/assets/" + enc(id)),
      list: async () => ({ assets: [], usage: {} })
    },
    downloads: {
      save: async ({ filename, data }) => {
        const b = data instanceof Blob ? data : new Blob([data], { type: "text/plain;charset=utf-8" });
        const a = document.createElement("a"); a.href = URL.createObjectURL(b); a.download = filename;
        document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
      }
    },
    sample: health.ai ? sample : null,
    health
  };
}

// The AI services a person can connect with their own key: Claude (Anthropic), ChatGPT (OpenAI) and Gemini (Google).
// The page always speaks one format (Anthropic's messages); this file translates it for the service in use.
// Nothing is stored at OpenAI or Google to continue a conversation (store: false): each request carries all of it.
import Anthropic from "@anthropic-ai/sdk";

export const PROVIDERS = {
  anthropic: { name: "Claude", company: "Anthropic", model: "claude-opus-5-5", models: ["claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5"] },
  openai: { name: "ChatGPT", company: "OpenAI", model: "gpt-6.2-sol", models: ["gpt-6.2-sol", "gpt-6.3-astra", "gpt-6-luna"] },
  google: { name: "Gemini", company: "Google", model: "gemini-helium", models: ["gemini-helium", "gemini-4-neon", "gemini-4-carbon"] },
};
export const isProvider = p => typeof p === "string" && Object.hasOwn(PROVIDERS, p);
export const okKey = k => typeof k === "string" && k.length >= 8 && k.length <= 400 && !/[^\x21-\x7e]/.test(k);
// Whose key it looks like, so one pasted under the wrong service is never sent to another company.
export const keyOwner = k => /^sk-ant-/.test(k) ? "anthropic" : /^sk-/.test(k) ? "openai" : /^(AIza|AQ\.)/.test(k) ? "google" : "";
export const okModel = m => typeof m === "string" && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,99}$/.test(m);

const MAX_OUT = 32000; // thinking counts towards it
const TIMEOUT = 280000;
const isObj = d => !!d && typeof d === "object" && !Array.isArray(d);
const aiError = (status, code, message) => Object.assign(new Error(message), { ai: true, status, code });

// One message per kind of failure; the service's own error text is not passed on.
function failure(p, status, detail = "") {
  const { name, company } = PROVIDERS[p], d = String(detail).toLowerCase();
  // (OpenAI and Google can mention billing in an ordinary "too many requests" answer, so the word alone doesn't count there)
  if ({ anthropic: /credit balance|billing/, openai: /insufficient_quota|credit_balance|spend_limit|usage_limit_exceeded/, google: /credits|prepay/ }[p].test(d) || status === 402) return aiError(402, "billing", `Your ${company} account is out of credit or has reached its spending limit.`);
  if (status === 401 || status === 403 || /api_key_invalid|api key not valid/.test(d)) return aiError(401, "not_granted", `${company} refused your API key. Check it in Settings.`);
  if (status === 429) return aiError(429, "rate_limited", `${company} says there have been too many requests. Wait a minute and try again.`);
  if (status === 404) return aiError(400, "no_model", `${company} doesn't offer that model to your key. Choose another in Settings.`);
  if (status === 400 || status === 413 || status === 422) return aiError(400, "invalid_argument", `${name} couldn't take that request.`);
  return aiError(502, "unavailable", `${name} isn't answering right now. Try again in a few minutes.`);
}

export function openAi({ urls = {}, log = () => { } } = {}) {
  const base = { openai: "https://api.openai.com/v1", google: "https://generativelanguage.googleapis.com/v1beta", ...urls };
  const trim = u => u.replace(/\/+$/, "");

  const post = async (p, path, headers, body, signal) => {
    let r, text;
    try {
      r = await fetch(trim(base[p]) + path, { method: body ? "POST" : "GET", headers: { ...(body ? { "Content-Type": "application/json" } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined, redirect: "error", signal: AbortSignal.any([AbortSignal.timeout(TIMEOUT), ...(signal ? [signal] : [])]) });
      text = await r.text();
    } catch (e) { if (signal && signal.aborted) throw e; log(`${PROVIDERS[p].name}: ${e.name === "TimeoutError" ? "timed out" : "couldn't connect"}`); throw failure(p, 503); }
    let j; try { j = JSON.parse(text); } catch { j = null; }
    if (!r.ok) {
      const e = Array.isArray(j) ? j[0] && j[0].error : j && j.error;
      log(`${PROVIDERS[p].name}: HTTP ${r.status}${e && (e.code || e.status) ? " " + String(e.code || e.status).slice(0, 60) : ""}`);
      throw failure(p, r.status, isObj(e) ? [e.code, e.status, e.type, e.message, JSON.stringify(e.details || "")].join(" ") : "");
    }
    if (!isObj(j)) throw failure(p, 502);
    return j;
  };
  const auth = { openai: key => ({ Authorization: "Bearer " + key }), google: key => ({ "x-goog-api-key": key, "Api-Revision": "2026-05-20" }) };
  // authToken is null so that a token in the server's environment is never sent along with a person's key
  const claude = key => key ? new Anthropic({ apiKey: key, authToken: null, timeout: TIMEOUT, maxRetries: 1 }) : new Anthropic({ timeout: TIMEOUT, maxRetries: 1 });
  const claudeFail = e => { if (e && e.ai) return e; if (e instanceof Anthropic.APIUserAbortError) return e; if (e instanceof Anthropic.APIError) { log(`Claude: ${e.status ? "HTTP " + e.status : "couldn't connect"}`); return failure("anthropic", e.status || 503, e.message); } log("Claude: " + (e && e.message || e).toString().slice(0, 120)); return failure("anthropic", e instanceof Anthropic.AnthropicError ? 401 : 503); };

  const blocksOf = m => typeof m.content === "string" ? [{ type: "text", text: m.content }] : Array.isArray(m.content) ? m.content.filter(isObj) : [];
  const rawOf = (bs, p, types) => { const r = bs.find(b => b.type === "raw" && b.provider === p); return r && Array.isArray(r.items) ? r.items.filter(x => isObj(x) && types.includes(x.type)) : null; };
  const resultText = b => typeof b.content === "string" ? b.content : JSON.stringify(b.content ?? "");
  const args = v => { if (isObj(v)) return v; try { const j = JSON.parse(v); return isObj(j) ? j : {}; } catch { return {}; } };

  const chat = {
    async anthropic({ key, model, messages, tools, effort, signal }) {
      const ms = messages.map(m => ({ role: m.role, content: typeof m.content === "string" ? m.content : blocksOf(m).filter(b => b.type !== "raw") }));
      const modern = /^claude-(fable|mythos|opus|sonnet|haiku)-5/.test(model);
      try {
        return await claude(key).beta.messages.create({
          model, max_tokens: 16000,
          ...(/^claude-(fable-5|opus-5|sonnet-5-5)/.test(model) ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" } : {}),
          ...(modern ? { output_config: { effort } } : {}),
          // Automatic prompt caching: each search round re-sends the whole conversation, which then bills at the cache-read rate.
          cache_control: { type: "ephemeral" },
          ...(tools.length ? { tools } : {}), messages: ms,
        }, { signal });
      } catch (e) { throw claudeFail(e); }
    },

    async openai({ key, model, messages, tools, signal }) {
      const input = [];
      for (const m of messages) {
        const bs = blocksOf(m);
        if (m.role === "assistant") {
          const raw = rawOf(bs, "openai", ["reasoning", "message", "function_call"]);
          if (raw) { input.push(...raw); continue; }
          for (const b of bs) {
            if (b.type === "text") input.push({ role: "assistant", content: String(b.text) });
            if (b.type === "tool_use") input.push({ type: "function_call", call_id: b.id, name: b.name, arguments: JSON.stringify(b.input || {}) });
          }
          continue;
        }
        const content = [];
        for (const b of bs) {
          if (b.type === "tool_result") input.push({ type: "function_call_output", call_id: b.tool_use_id, output: resultText(b) });
          if (b.type === "text") content.push({ type: "input_text", text: String(b.text) });
          if (b.type === "image" && isObj(b.source)) content.push({ type: "input_image", image_url: `data:${b.source.media_type};base64,${b.source.data}` });
        }
        if (content.length) input.push({ role: "user", content });
      }
      const r = await post("openai", "/responses", auth.openai(key), {
        model, store: false, max_output_tokens: MAX_OUT, input,
        ...(tools.length ? { tools: tools.map(t => ({ type: "function", name: t.name, description: t.description, parameters: t.input_schema, strict: false })) } : {}),
      }, signal);
      if (r.status === "failed") throw failure("openai", 502, r.error && r.error.code);
      const out = (Array.isArray(r.output) ? r.output : []).filter(isObj), msgs = out.filter(x => x.type === "message");
      const final = msgs.some(x => x.phase === "final_answer") ? msgs.filter(x => x.phase === "final_answer") : msgs; // leave out progress notes
      const parts = final.flatMap(x => Array.isArray(x.content) ? x.content : []), calls = out.filter(x => x.type === "function_call");
      const text = parts.filter(c => c.type === "output_text").map(c => c.text).join("");
      return reply("openai", out, text, calls.map(c => ({ type: "tool_use", id: c.call_id, name: c.name, input: args(c.arguments) })),
        !text && parts.some(c => c.type === "refusal") || isObj(r.incomplete_details) && r.incomplete_details.reason === "content_filter" ? "refusal" : r.status === "incomplete" ? "max_tokens" : "");
    },

    async google({ key, model, messages, tools, signal }) {
      const input = [], names = new Map();
      for (const m of messages) {
        const bs = blocksOf(m);
        if (m.role === "assistant") {
          for (const b of bs) if (b.type === "tool_use") names.set(b.id, b.name);
          const raw = rawOf(bs, "google", ["thought", "function_call", "model_output"]);
          if (raw) { input.push(...raw); continue; }
          for (const b of bs) {
            if (b.type === "text") input.push({ type: "model_output", content: [{ type: "text", text: String(b.text) }] });
            if (b.type === "tool_use") input.push({ type: "function_call", id: b.id, name: b.name, arguments: b.input || {} });
          }
          continue;
        }
        const content = [];
        for (const b of bs) {
          if (b.type === "tool_result") input.push({ type: "function_result", name: names.get(b.tool_use_id) || "", call_id: b.tool_use_id, result: [{ type: "text", text: resultText(b) }], ...(b.is_error ? { is_error: true } : {}) });
          if (b.type === "text") content.push({ type: "text", text: String(b.text) });
          if (b.type === "image" && isObj(b.source)) content.push({ type: "image", data: b.source.data, mime_type: b.source.media_type });
        }
        if (content.length) input.push({ type: "user_input", content });
      }
      const r = await post("google", "/interactions", auth.google(key), {
        model, store: false, input, generation_config: { max_output_tokens: MAX_OUT },
        ...(tools.length ? { tools: tools.map(t => ({ type: "function", name: t.name, description: t.description, parameters: t.input_schema })) } : {}),
      }, signal);
      if (r.status === "failed" || r.status === "cancelled") throw failure("google", 502);
      const out = (Array.isArray(r.steps) ? r.steps : []).filter(isObj);
      const text = out.filter(x => x.type === "model_output").flatMap(x => Array.isArray(x.content) ? x.content : []).filter(c => isObj(c) && c.type === "text").map(c => c.text).join("");
      return reply("google", out, text, out.filter(x => x.type === "function_call").map(c => ({ type: "tool_use", id: c.id, name: c.name, input: args(c.arguments) })), r.status === "incomplete" ? "max_tokens" : "");
    },
  };
  // The service's own items go back to the page untouched (type "raw") and are sent again with the next request, as both services ask.
  const reply = (provider, items, text, calls, stop) => ({ role: "assistant", content: [{ type: "raw", provider, items }, ...(text ? [{ type: "text", text }] : []), ...calls], stop_reason: stop || (calls.length ? "tool_use" : "end_turn") });

  // Looks the model up with the key, which costs nothing. Throws when the key or the model is refused.
  const check = async (p, key, model) => {
    if (p === "anthropic") { try { await claude(key).models.retrieve(model, {}, { timeout: 15000, maxRetries: 0 }); } catch (e) { throw claudeFail(e); } return; }
    await post(p, "/models/" + encodeURIComponent(model), auth[p](key), null, AbortSignal.timeout(15000)).catch(e => { throw e && e.ai ? e : failure(p, 503); });
  };
  return { chat: (p, o) => chat[p](o), check };
}

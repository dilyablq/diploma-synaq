// Общая логика: подключение к Supabase, вызов модели, промпты, индекс и показатели.
import { t, getLang } from "./i18n.js";

export const SUPABASE_CDN = "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm";

export const BLOCKS = ["partners", "activities", "resources", "value", "relationships", "channels", "segments", "costs", "revenue"];
export const RISKS = ["high", "medium", "low"];
export const TYPES = ["desirability", "feasibility", "viability"];
export const STATUSES = ["untested", "testing", "confirmed", "refuted", "inconclusive"];

// ---------- утилиты ----------
export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
export const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
export const norm = (s) => String(s || "").toLowerCase().replace(/[«»"“”„'’.,;:!?()\[\]\-–—…]/g, " ").replace(/\s+/g, " ").trim();
export const words = (s) => String(s || "").trim().split(/\s+/).filter(Boolean).length;
export const quoteFound = (q, text) => { const n = norm(q); return n.length > 3 && norm(text).includes(n); };
export const pick = (v, allowed, fallback) => (allowed.includes(v) ? v : fallback);

export function download(name, content, type = "text/plain") {
  const blob = new Blob([content], { type: `${type};charset=utf-8` });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
}

export function toCSV(rows) {
  if (!rows.length) return "";
  const cols = Object.keys(rows[0]);
  const cell = (v) => {
    const s = v == null ? "" : typeof v === "object" ? JSON.stringify(v) : String(v);
    return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return "﻿" + [cols.join(","), ...rows.map((r) => cols.map((c) => cell(r[c])).join(","))].join("\n");
}

// ---------- Supabase ----------
let _sb = null;
export async function supabase() {
  if (_sb) return _sb;
  const r = await fetch("/api/config");
  const cfg = await r.json().catch(() => ({}));
  if (!r.ok || !cfg.supabaseUrl) throw new Error(t("err.config"));
  const { createClient } = await import(SUPABASE_CDN);
  _sb = createClient(cfg.supabaseUrl, cfg.supabaseAnonKey, { auth: { persistSession: true, autoRefreshToken: true } });
  return _sb;
}

// ---------- модель ----------
export class LLMError extends Error {
  constructor(code) { super(t(`err.${code}`) === `err.${code}` ? t("err.generic") : t(`err.${code}`)); this.code = code; }
}

// Бесплатный тариф модели ограничивает число токенов в минуту, поэтому при ответе
// «превышен лимит» запрос повторяется с паузой (до трёх раз).
export async function llm(prompt, temperature = 0.5) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await llmOnce(prompt, temperature);
    } catch (e) {
      if (e.code !== "rate_limited" || attempt >= 3) throw e;
      await new Promise((r) => setTimeout(r, 8000 * (attempt + 1)));
    }
  }
}

async function llmOnce(prompt, temperature) {
  const sb = await supabase();
  const { data } = await sb.auth.getSession();
  const token = data?.session?.access_token || "";
  const started = performance.now();
  let res;
  try {
    res = await fetch("/api/llm", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ prompt, temperature }),
    });
  } catch {
    throw new LLMError("model_unreachable");
  }
  const out = await res.json().catch(() => ({ error: "bad_json" }));
  if (!res.ok || out.error) throw new LLMError(out.error || "generic");
  return { json: out.json, model: out.model, ms: Math.round(performance.now() - started) };
}

// ---------- промпты ----------
const LANG_NAME = () => t("lang.name");

const HEAD = (text) => `You are one module of an explainable decision-support system that helps early-stage founders validate a business model.
Work ONLY with the founder's text below. Do not invent facts about the market, customers, competitors, prices or numbers that are not in the text.
Write every human-readable field in ${LANG_NAME()}. Quotes must be copied verbatim from the founder's text, in the language of that text.
Return ONLY a JSON object, with no commentary.

FOUNDER'S TEXT:
"""${text}"""
`;

export const P = {
  questions: (idea) => HEAD(idea) + `
TASK: Ask 5 follow-up questions in the spirit of Customer Development that would most improve the business model. Cover the biggest gaps first: who exactly the customer is, the problem and how they solve it today, willingness to pay and price, how the first customers will be reached, and key resources or partners. Each question must be specific to this idea, one sentence, and not answerable with yes or no.
FORMAT: {"questions":[{"id":"Q1","block":"segments","text":""}]}
"block" is one of: ${BLOCKS.join(", ")}.`,

  canvas: (text) => HEAD(text) + `
TASK: Map the text onto the 9 blocks of the Business Model Canvas.
FORMAT: {"canvas":{"segments":{"text":"","quote":"","status":""},"value":{},"channels":{},"relationships":{},"revenue":{},"resources":{},"activities":{},"partners":{},"costs":{}},"missing":[""]}
RULES: For each block, "text" summarizes in 1–2 sentences what the founder said. "quote" is an exact verbatim quote from the text. "status" is "stated" or "unknown"; if the text says nothing about a block, leave "text" and "quote" empty and set "unknown". Never fill a block with guesses. "missing" lists 2–4 questions the founder should answer first.`,

  hypotheses: (text) => HEAD(text) + `
TASK: Formulate the 6–8 most important assumptions as testable hypotheses.
FORMAT: {"hypotheses":[{"id":"H1","block":"segments","statement":"","type":"","risk":"","why":"","quote":"","basis":""}]}
RULES: "statement" follows the pattern "We believe that [who] will [do or get what]; we measure [metric]; success means [threshold] within [time]" (written in ${LANG_NAME()}). "block" is one of: ${BLOCKS.join(", ")}. "type" is "desirability", "feasibility" or "viability". "risk" is "high", "medium" or "low": how harmful it is if the assumption is wrong and how little evidence the text gives for it. "why" explains the risk in one or two plain sentences. "quote" is an exact verbatim quote from the text, or "" if the hypothesis comes from missing information. "basis" is "founder" if the founder stated the assumption, or "system" if you inferred it.`,

  rerun: (text, hs) => HEAD(text) + `
ASSUMPTIONS:
${hs.map((h) => `${h.id}: ${h.statement}`).join("\n")}
TASK: Rate the risk of each assumption independently as "high", "medium" or "low": how harmful it is if the assumption is wrong and how little evidence the text gives for it.
FORMAT: {"H1":"high","H2":"low"}`,

  experiments: (text, hs) => HEAD(text) + `
HYPOTHESES TO TEST:
${hs.map((h) => `${h.id}: ${h.statement}`).join("\n")}
TASK: For each hypothesis, propose one low-cost experiment.
FORMAT: {"experiments":[{"hypothesis":"H1","method":"","who":"","measure":"","success":"","sample":20,"cost":"","limits":""}]}
RULES: "method" says what to do (interviews, survey, landing page, pre-sale, concierge pilot, etc.). "who" says with whom. "measure" names the metric. "success" is a numeric threshold fixed in advance. "sample" is the planned number of people or observations (an integer). "cost" is "low", "medium" or "high". "limits" names the main limitation of the test. Interest expressed in a conversation does not count as willingness to pay.`,
};

export function composeText(d) {
  const qa = (d.interview || []).filter((q) => (q.answer || "").trim());
  let s = (d.idea || "").trim();
  if (qa.length) s += "\n\n" + qa.map((q) => `${q.text}\n${q.answer.trim()}`).join("\n\n");
  return s;
}

// ---------- нормализация ответов модели ----------
export function normCanvas(c) {
  const cv = (c && c.canvas) || {};
  const out = {};
  for (const k of BLOCKS) {
    const b = cv[k] || {};
    const text = String(b.text || "").trim();
    out[k] = { text, quote: String(b.quote || "").trim(), status: text && b.status !== "unknown" ? "stated" : "unknown", decision: null, edited: "" };
  }
  return { canvas: out, missing: Array.isArray(c?.missing) ? c.missing.map(String).slice(0, 5) : [] };
}

export function normHyps(h) {
  const list = Array.isArray(h?.hypotheses) ? h.hypotheses : [];
  return list.slice(0, 8).map((x, i) => ({
    id: `H${i + 1}`,
    srcId: String(x.id || `H${i + 1}`),
    block: pick(x.block, BLOCKS, "value"),
    statement: String(x.statement || "").trim(),
    type: pick(x.type, TYPES, "desirability"),
    risk: pick(x.risk, RISKS, "medium"),
    why: String(x.why || "").trim(),
    quote: String(x.quote || "").trim(),
    basis: x.basis === "founder" ? "founder" : "system",
    votes: [],
    confidence: "na",
    decision: null,
    edited: "",
    status: "untested",
  })).filter((x) => x.statement);
}

export function confidenceFrom(votes) {
  const v = votes.filter((x) => RISKS.includes(x));
  if (v.length < 3) return "na";
  const cnt = {};
  v.forEach((x) => (cnt[x] = (cnt[x] || 0) + 1));
  const top = Math.max(...Object.values(cnt));
  return top === 3 ? "high" : top === 2 ? "medium" : "low";
}

export function normExps(e, hs, startN = 1) {
  const list = Array.isArray(e?.experiments) ? e.experiments : [];
  const ids = new Set(hs.map((h) => h.id));
  return list.map((x, i) => ({
    id: `E${startN + i}`,
    hypothesis: ids.has(x.hypothesis) ? x.hypothesis : hs[i]?.id,
    method: String(x.method || ""),
    who: String(x.who || ""),
    measure: String(x.measure || ""),
    success: String(x.success || ""),
    sample: Math.max(1, Math.min(10000, parseInt(x.sample, 10) || 10)),
    cost: pick(x.cost, ["low", "medium", "high"], "low"),
    limits: String(x.limits || ""),
    decision: null,
    result: null,
  })).filter((x) => x.hypothesis && x.method);
}

// ---------- индекс валидации ----------
export function computeIndex(d) {
  const hs = (d.hypotheses || []).filter((h) => h.decision !== "rejected");
  const risky = hs.filter((h) => h.risk === "high" || h.risk === "medium");
  const tested = risky.filter((h) => h.status === "confirmed" || h.status === "refuted");
  const H = risky.length ? tested.length / risky.length : 0;
  const cv = d.canvas || {};
  const okBlocks = BLOCKS.filter((k) => cv[k] && (cv[k].decision === "accepted" || cv[k].decision === "edited"));
  const C = okBlocks.length / 9;
  const res = (d.experiments || []).filter((e) => e.result);
  const good = res.filter((e) => Number(e.result.sampleActual) >= Number(e.sample));
  const E = res.length ? good.length / res.length : 0;
  const value = Math.round(100 * (0.5 * H + 0.2 * C + 0.3 * E));
  const untestedRisky = risky
    .filter((h) => !(h.status === "confirmed" || h.status === "refuted"))
    .sort((a, b) => RISKS.indexOf(a.risk) - RISKS.indexOf(b.risk));
  return { value, H, C, E, risky: risky.length, tested: tested.length, blocksOk: okBlocks.length, results: res.length, good: good.length, untestedRisky, hasData: !!(d.hypotheses || []).length };
}

// ---------- показатели для режима исследования ----------
export function computeMetrics(d) {
  const text = composeText(d);
  const hs = d.hypotheses || [];
  const cv = d.canvas || {};
  const t1 = hs.length ? hs.filter((h) => (h.quote || h.basis) && h.why && h.confidence !== "na").length / hs.length : null;
  const quotes = [...BLOCKS.map((k) => cv[k]?.quote).filter(Boolean), ...hs.map((h) => h.quote).filter(Boolean)];
  const qf = quotes.length ? quotes.filter((q) => quoteFound(q, text)).length / quotes.length : null;
  const withVotes = hs.filter((h) => h.confidence !== "na");
  const agree = withVotes.length ? withVotes.filter((h) => h.confidence === "high").length / withVotes.length : null;
  const decided = [...BLOCKS.map((k) => cv[k]).filter((b) => b && b.decision), ...hs.filter((h) => h.decision)];
  const acc = decided.length ? decided.filter((x) => x.decision === "accepted" || x.decision === "edited").length / decided.length : null;
  return { t1, qf, quotesN: quotes.length, agree, agreeN: withVotes.length, acc, decidedN: decided.length };
}

export const pct = (x) => (x == null ? "—" : `${Math.round(x * 100)}%`);

export function fmtDate(iso) {
  try {
    const loc = { ru: "ru-RU", en: "en-GB", kk: "kk-KZ" }[getLang()] || "ru-RU";
    return new Date(iso).toLocaleString(loc, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  } catch { return iso; }
}

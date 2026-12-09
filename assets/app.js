// Приложение: вход, проекты, интервью, канва, гипотезы, эксперименты, индекс, режим исследования.
import { t, applyI18n, langSwitch, getLang } from "./i18n.js";
import {
  $, $$, esc, words, quoteFound, supabase, llm, P, BLOCKS, RISKS, composeText,
  normCanvas, normHyps, normExps, confidenceFrom, computeIndex, computeMetrics, pct,
  download, toCSV, fmtDate,
} from "./core.js";

const view = $("#view");
const S = { sb: null, session: null, project: null, eventsN: 0, busy: false, filter: "all", editing: null, recording: null, saveTimer: null, progress: null };

// ---------- общие помощники ----------
function toast(msg) {
  const el = document.createElement("div");
  el.className = "toast";
  el.textContent = msg;
  document.body.appendChild(el);
  setTimeout(() => el.remove(), 2600);
}
const go = (hash) => { if (location.hash !== hash) location.hash = hash; else route(); };
const D = () => S.project.data;
const textUsed = () => D().textUsed || composeText(D());

function quoteLine(q) {
  if (!q) return `<div class="quote"><span class="sys">${esc(t("q.none"))}</span></div>`;
  const ok = quoteFound(q, textUsed());
  return `<div class="quote">«${esc(q)}» ${ok ? `<span class="ok">✓ ${esc(t("q.found"))}</span>` : `<span class="bad">✗ ${esc(t("q.notFound"))}</span>`}</div>`;
}
const riskChip = (r) => `<span class="chip ${r === "high" ? "hi" : r === "medium" ? "md" : "lo"}"><span class="dot"></span>${esc(t("risk.label", { v: t("risk." + r) }))}</span>`;
const votesHtml = (v) => `<span class="votes">${(v || []).map((x) => `<i class="${esc(x)}" title="${esc(t("risk." + x))}"></i>`).join("")}</span>`;
const statusChip = (s) => `<span class="chip st-${esc(s)}">${esc(t("st." + s))}</span>`;

function decisionCtrl(kind, id, decision) {
  if (decision) {
    return `<span class="dstate ${esc(decision)}">${esc(t("d." + decision))}</span>
      <button class="btn btn-ghost btn-sm" data-act="undo" data-kind="${kind}" data-id="${esc(id)}">${esc(t("d.undo"))}</button>`;
  }
  return `<button class="btn btn-soft btn-sm" data-act="accept" data-kind="${kind}" data-id="${esc(id)}">${esc(t("d.accept"))}</button>
    <button class="btn btn-ghost btn-sm" data-act="edit" data-kind="${kind}" data-id="${esc(id)}">${esc(t("d.edit"))}</button>
    <button class="btn btn-danger btn-sm" data-act="reject" data-kind="${kind}" data-id="${esc(id)}">${esc(t("d.reject"))}</button>`;
}

// ---------- журнал событий и сохранение ----------
async function logEvent(type, payload = {}) {
  if (!S.project) return;
  try {
    const { error } = await S.sb.from("events").insert({ project_id: S.project.id, type, payload: { ...payload, lang: getLang() } });
    if (!error) S.eventsN++;
  } catch {}
}

function setSaveState(key) {
  const el = $("#savestate");
  if (el) el.textContent = key ? t(key) : "";
}

function scheduleSave() {
  clearTimeout(S.saveTimer);
  setSaveState("p.saving");
  S.saveTimer = setTimeout(saveNow, 600);
}

async function saveNow() {
  clearTimeout(S.saveTimer);
  const p = S.project;
  if (!p) return;
  p.updated_at = new Date().toISOString();
  const { error } = await S.sb.from("projects").update({
    title: p.title, lang: p.lang, synthetic: p.synthetic, case_label: p.case_label, data: p.data, updated_at: p.updated_at,
  }).eq("id", p.id);
  setSaveState(error ? "p.saveErr" : "p.saved");
}

// ---------- шапка ----------
function renderHeader() {
  const email = S.session?.user?.email || "";
  $("#who").textContent = email;
  $("#logout").classList.toggle("hidden", !S.session);
}

// ---------- маршруты ----------
async function route() {
  applyI18n();
  document.title = t("meta.title");
  renderHeader();
  const h = location.hash.replace(/^#\/?/, "");
  const [page, id, tab] = h.split("/");
  if (!S.session && page !== "login" && page !== "signup") return go("#/login");
  if (S.session && (page === "login" || page === "signup")) return go("#/projects");
  if (page === "login" || page === "signup") return renderAuth(page);
  if (page === "p" && id) return renderProject(id, tab || "interview");
  return renderProjects();
}

// ---------- вход и регистрация ----------
function renderAuth(mode) {
  const signup = mode === "signup";
  view.innerHTML = `
  <div class="center-card">
    <h2>${esc(t(signup ? "auth.signup" : "auth.login"))}</h2>
    <form id="af" novalidate>
      <div class="field"><label for="em">${esc(t("auth.email"))}</label><input id="em" type="email" autocomplete="email" required placeholder="you@example.kz"></div>
      <div class="field"><label for="pw">${esc(t("auth.password"))}</label><input id="pw" type="password" autocomplete="${signup ? "new-password" : "current-password"}" required minlength="8">
        ${signup ? `<div class="hint">${esc(t("auth.pwHint"))}</div>` : ""}</div>
      <div id="amsg"></div>
      <button class="btn btn-primary" style="width:100%" id="asub">${esc(t(signup ? "auth.doSignup" : "auth.doLogin"))}</button>
    </form>
    <p class="small" style="margin-top:16px;text-align:center"><a href="#/${signup ? "login" : "signup"}">${esc(t(signup ? "auth.toLogin" : "auth.toSignup"))}</a></p>
    <p class="privacy">🔒 <span>${esc(t("auth.privacy"))}</span></p>
  </div>`;
  $("#af").onsubmit = async (e) => {
    e.preventDefault();
    const email = $("#em").value.trim();
    const password = $("#pw").value;
    const msg = $("#amsg");
    if (password.length < 8) { msg.innerHTML = `<div class="msg err">${esc(t("auth.short"))}</div>`; return; }
    $("#asub").disabled = true;
    try {
      const res = signup ? await S.sb.auth.signUp({ email, password }) : await S.sb.auth.signInWithPassword({ email, password });
      if (res.error) throw res.error;
      if (signup && !res.data.session) { msg.innerHTML = `<div class="msg ok">${esc(t("auth.checkMail"))}</div>`; }
    } catch (err) {
      msg.innerHTML = `<div class="msg err">${esc(t("auth.err", { msg: err.message || t("err.generic") }))}</div>`;
    }
    $("#asub").disabled = false;
  };
}

// ---------- список проектов ----------
async function renderProjects() {
  S.project = null;
  view.innerHTML = `<div class="loading">${esc(t("loading"))}</div>`;
  const { data, error } = await S.sb.from("projects").select("id,title,synthetic,case_label,data,updated_at").order("updated_at", { ascending: false });
  if (error) { view.innerHTML = `<div class="msg err">${esc(error.message)}</div>`; return; }
  const list = data || [];
  view.innerHTML = `
  <div class="head-row"><h2 style="margin:0">${esc(t("pj.title"))}</h2><button class="btn btn-primary" id="newp">+ ${esc(t("pj.new"))}</button></div>
  ${list.length ? `<div class="plist">${list.map((p) => {
    const ix = computeIndex(p.data || {});
    return `<article class="pcard" data-open="${esc(p.id)}">
      <h3>${esc(p.title || t("pj.untitled"))}</h3>
      <div class="row">${ix.hasData ? `<span class="chip id">${esc(t("pj.index", { v: ix.value }))}</span>` : ""}${p.synthetic ? `<span class="chip syn">${esc(t("pj.synthetic"))}${p.case_label ? " · " + esc(p.case_label) : ""}</span>` : ""}</div>
      <p class="small muted" style="margin:0">${esc((p.data?.idea || "").slice(0, 140))}${(p.data?.idea || "").length > 140 ? "…" : ""}</p>
      <div class="actions"><span class="small muted">${esc(t("pj.updated", { date: fmtDate(p.updated_at) }))}</span>
        <button class="btn btn-danger btn-sm" data-del="${esc(p.id)}" data-title="${esc(p.title || t("pj.untitled"))}">${esc(t("pj.delete"))}</button></div>
    </article>`;
  }).join("")}</div>` : `<div class="empty">${esc(t("pj.empty"))}</div>`}`;
  $("#newp").onclick = async () => {
    const { data: row, error: e2 } = await S.sb.from("projects").insert({ title: "", lang: getLang(), data: {} }).select().single();
    if (e2) return toast(e2.message);
    go(`#/p/${row.id}/interview`);
  };
  view.onclick = async (e) => {
    const del = e.target.closest("[data-del]");
    if (del) {
      e.stopPropagation();
      if (!confirm(t("pj.confirmDelete", { title: del.dataset.title }))) return;
      const { error: e3 } = await S.sb.from("projects").delete().eq("id", del.dataset.del);
      if (e3) return toast(e3.message);
      return renderProjects();
    }
    const open = e.target.closest("[data-open]");
    if (open) go(`#/p/${open.dataset.open}/interview`);
  };
}

// ---------- проект ----------
const TABS = ["interview", "canvas", "hyp", "exp", "index", "research"];

async function renderProject(id, tab) {
  view.onclick = null;
  if (!TABS.includes(tab)) tab = "interview";
  if (!S.project || S.project.id !== id) {
    view.innerHTML = `<div class="loading">${esc(t("loading"))}</div>`;
    const { data, error } = await S.sb.from("projects").select("*").eq("id", id).single();
    if (error || !data) { view.innerHTML = `<div class="msg err">${esc(error?.message || "404")}</div>`; return; }
    data.data = data.data || {};
    S.project = data;
    S.eventsN = 0;
    S.editing = null;
    S.recording = null;
    S.sb.from("events").select("id", { count: "exact", head: true }).eq("project_id", id).then((r) => { S.eventsN = r.count || 0; });
  }
  const p = S.project;
  const d = p.data;
  const nH = (d.hypotheses || []).length;
  const nE = (d.experiments || []).length;
  const ix = computeIndex(d);
  view.innerHTML = `
  <a href="#/projects" class="small" style="text-decoration:none">${esc(t("p.back"))}</a>
  <div class="ptitle"><input id="ptitle" type="text" value="${esc(p.title)}" placeholder="${esc(t("p.titlePh"))}" aria-label="${esc(t("p.titlePh"))}">
    ${p.synthetic ? `<span class="chip syn">${esc(t("pj.synthetic"))}${p.case_label ? " · " + esc(p.case_label) : ""}</span>` : ""}
    <span class="save-state" id="savestate"></span></div>
  <nav class="tabs" role="tablist">
    ${TABS.map((k) => {
      const n = k === "hyp" ? nH : k === "exp" ? nE : k === "index" && ix.hasData ? ix.value : null;
      return `<button role="tab" data-tab="${k}" class="${k === tab ? "on" : ""}" aria-selected="${k === tab}">${esc(t("tab." + k))}${n != null && n !== 0 ? `<span class="n">${n}</span>` : ""}</button>`;
    }).join("")}
  </nav>
  <div id="tabbody"></div>`;
  $("#ptitle").oninput = (e) => { p.title = e.target.value; scheduleSave(); };
  $(".tabs").onclick = (e) => { const b = e.target.closest("[data-tab]"); if (b) go(`#/p/${p.id}/${b.dataset.tab}`); };
  const body = $("#tabbody");
  ({ interview: tabInterview, canvas: tabCanvas, hyp: tabHyp, exp: tabExp, index: tabIndex, research: tabResearch })[tab](body);
}

const rerender = () => route();

// ---------- вкладка «Интервью» ----------
function tabInterview(body) {
  const d = D();
  const built = !!(d.hypotheses || []).length;
  const qs = d.interview || [];
  body.innerHTML = `
  <div class="two">
    <div>
      <div class="panel">
        <h3>${esc(t("iv.title"))}</h3>
        <p class="small muted">${esc(t("iv.sub"))}</p>
        <textarea id="idea" rows="9" placeholder="${esc(t("iv.ph"))}">${esc(d.idea || "")}</textarea>
        <div class="btnrow" style="justify-content:space-between"><span class="small muted" id="wc">${esc(t("iv.words", { n: words(d.idea) }))}</span>
          <button class="btn btn-ghost btn-sm" id="ex">${esc(t("iv.example"))}</button></div>
        <div class="btnrow">
          <button class="btn btn-primary" id="askq" ${S.busy ? "disabled" : ""}>${esc(t("iv.ask"))}</button>
          <button class="btn btn-ghost" id="skip" ${S.busy ? "disabled" : ""}>${esc(t(built ? "iv.rebuild" : "iv.skip"))}</button>
        </div>
        <div id="ivmsg"></div>
        <p class="privacy" style="margin-top:14px">🔒 <span>${esc(t("iv.privacy"))}</span></p>
      </div>
      ${qs.length ? `<div class="panel">
        <h3>${esc(t("iv.qTitle"))}</h3>
        <p class="small muted">${esc(t("iv.qSub"))}</p>
        ${qs.map((q, i) => `<div class="qa"><div class="q"><span class="chip id">${i + 1}</span><span>${esc(q.text)}</span></div>
          <textarea data-qa="${i}" placeholder="${esc(t("iv.aPh"))}">${esc(q.answer || "")}</textarea></div>`).join("")}
        <div class="btnrow"><button class="btn btn-primary" id="build" ${S.busy ? "disabled" : ""}>${esc(t(built ? "iv.rebuild" : "iv.build"))}</button></div>
      </div>` : ""}
    </div>
    <div class="panel" id="prog">${progressHtml()}</div>
  </div>`;
  const idea = $("#idea");
  idea.oninput = () => { d.idea = idea.value; $("#wc").textContent = t("iv.words", { n: words(idea.value) }); scheduleSave(); };
  $("#ex").onclick = () => { idea.value = t("iv.example.text"); idea.oninput(); };
  $$("[data-qa]").forEach((ta) => { ta.oninput = () => { qs[+ta.dataset.qa].answer = ta.value; scheduleSave(); }; });
  $("#askq").onclick = () => askQuestions();
  $("#skip").onclick = () => buildModel();
  const b = $("#build");
  if (b) b.onclick = () => buildModel();
}

function progressHtml() {
  const pr = S.progress;
  const d = D();
  if (!pr) {
    const ix = computeIndex(d);
    if (!ix.hasData) return `<h3>${esc(t("how.title"))}</h3><ol class="small muted" style="padding-left:18px;margin:0">
      ${[1, 2, 3, 4, 5].map((i) => `<li style="margin-bottom:8px"><b>${esc(t(`how.${i}.t`))}.</b> ${esc(t(`how.${i}.d`))}</li>`).join("")}</ol>`;
    return `<h3>${esc(t("i.title"))}</h3><div class="gauge">${ring(ix.value)}<div class="small muted">${esc(t("i.sub"))}</div></div>
      <div class="btnrow"><a class="btn btn-soft btn-sm" href="#/p/${S.project.id}/canvas">${esc(t("tab.canvas"))} →</a><a class="btn btn-soft btn-sm" href="#/p/${S.project.id}/hyp">${esc(t("tab.hyp"))} →</a></div>`;
  }
  return `<h3>${esc(t(pr.kind === "questions" ? "run.questions" : "run.title"))}</h3>
    <ul class="progress">${pr.steps.map((s, i) => `<li class="${i < pr.at ? "done" : i === pr.at ? "on" : ""}"><span class="ic"></span>${esc(t(s))}</li>`).join("")}</ul>
    ${pr.error ? `<div class="msg err">${esc(t("run.fail", { msg: pr.error }))}</div>` : ""}`;
}
function setProgress(p) {
  S.progress = p;
  const el = $("#prog");
  if (el) el.innerHTML = progressHtml();
}
function setBusy(b) {
  S.busy = b;
  ["#askq", "#skip", "#build"].forEach((s) => { const el = $(s); if (el) el.disabled = b; });
}

async function call(stage, prompt, temperature) {
  try {
    const r = await llm(prompt, temperature);
    D().model = r.model;
    logEvent("llm_output", { stage, ms: r.ms, model: r.model, temperature, prompt_chars: prompt.length, output: r.json });
    return r.json;
  } catch (e) {
    logEvent("llm_error", { stage, code: e.code || "generic" });
    throw e;
  }
}

function ideaOk() {
  const d = D();
  if (words(d.idea) < 25) { $("#ivmsg").innerHTML = `<div class="msg err">${esc(t("iv.min"))}</div>`; return false; }
  $("#ivmsg").innerHTML = "";
  return true;
}

async function askQuestions() {
  if (S.busy || !ideaOk()) return;
  setBusy(true);
  setProgress({ kind: "questions", steps: ["run.questions", "run.done"], at: 0 });
  try {
    const r = await call("questions", P.questions(D().idea), 0.5);
    const qs = (Array.isArray(r.questions) ? r.questions : []).slice(0, 6).map((q, i) => ({ id: `Q${i + 1}`, block: String(q.block || ""), text: String(q.text || "").trim(), answer: "" })).filter((q) => q.text);
    D().interview = qs;
    await saveNow();
    S.progress = null;
    S.busy = false;
    rerender();
  } catch (e) {
    setProgress({ ...S.progress, error: e.message });
    setBusy(false);
  }
}

async function buildModel() {
  if (S.busy || !ideaOk()) return;
  const d = D();
  const hasResults = (d.experiments || []).some((e) => e.result);
  if ((d.hypotheses || []).length && !confirm(t("iv.rebuildWarn"))) return;
  if (hasResults) logEvent("rebuild_discard_results", { n: d.experiments.filter((e) => e.result).length });
  setBusy(true);
  const steps = ["run.canvas", "run.hyp", "run.rerun", "run.exp", "run.done"];
  setProgress({ kind: "build", steps, at: 0 });
  const text = composeText(d);
  try {
    const c = normCanvas(await call("canvas", P.canvas(text), 0.3));
    setProgress({ kind: "build", steps, at: 1 });
    const hs = normHyps(await call("hypotheses", P.hypotheses(text), 0.5));
    if (!hs.length) throw new Error(t("err.bad_json"));
    hs.forEach((h) => (h.votes = [h.risk]));
    setProgress({ kind: "build", steps, at: 2 });
    for (let i = 0; i < 2; i++) {
      try {
        const r = await call("rerun", P.rerun(text, hs), 0.7);
        hs.forEach((h) => { const v = r && r[h.id]; if (RISKS.includes(v)) h.votes.push(v); });
      } catch (e) {
        if (e.code === "auth_required") throw e;
      }
    }
    hs.forEach((h) => (h.confidence = confidenceFrom(h.votes)));
    setProgress({ kind: "build", steps, at: 3 });
    const top = [...hs].sort((a, b) => RISKS.indexOf(a.risk) - RISKS.indexOf(b.risk)).filter((h) => h.risk !== "low").slice(0, 3);
    let exps = [];
    if (top.length) exps = normExps(await call("experiments", P.experiments(text, top), 0.5), top, 1);
    Object.assign(d, { canvas: c.canvas, missing: c.missing, hypotheses: hs, experiments: exps, textUsed: text, builtAt: new Date().toISOString(), outLang: getLang() });
    if (!S.project.title) S.project.title = d.idea.trim().split(/\s+/).slice(0, 6).join(" ").replace(/[.,;:]$/, "");
    S.project.lang = getLang();
    await saveNow();
    logEvent("build", { hypotheses: hs.length, experiments: exps.length, text_words: words(text), interview_answered: (d.interview || []).filter((q) => (q.answer || "").trim()).length });
    S.progress = null;
    S.busy = false;
    go(`#/p/${S.project.id}/canvas`);
  } catch (e) {
    setProgress({ ...S.progress, error: e.message });
    setBusy(false);
  }
}

// ---------- решения пользователя (канва и гипотезы) ----------
function blockRisk(k) {
  const hs = (D().hypotheses || []).filter((h) => h.block === k && h.decision !== "rejected");
  if (hs.some((h) => h.risk === "high")) return "high";
  if (hs.some((h) => h.risk === "medium")) return "medium";
  return "";
}

function target(kind, id) {
  const d = D();
  return kind === "block" ? d.canvas?.[id] : (d.hypotheses || []).find((h) => h.id === id);
}

function bindDecisions(root) {
  root.onclick = (e) => {
    const b = e.target.closest("[data-act]");
    if (!b) return;
    const { act, kind, id } = b.dataset;
    const x = target(kind, id);
    if (!x) return;
    if (act === "edit") { S.editing = `${kind}:${id}`; return rerender(); }
    if (act === "cancel") { S.editing = null; return rerender(); }
    if (act === "save") {
      const ta = $(`[data-edit="${kind}:${id}"]`);
      const val = (ta?.value || "").trim();
      const old = x.edited || (kind === "block" ? x.text : x.statement);
      x.edited = val;
      x.decision = "edited";
      S.editing = null;
      logEvent("decision", { target: kind, id, decision: "edited", old, new: val });
      scheduleSave();
      return rerender();
    }
    if (act === "undo") {
      logEvent("decision", { target: kind, id, decision: "undo", was: x.decision });
      x.decision = null;
      x.edited = "";
      scheduleSave();
      return rerender();
    }
    if (act === "accept" || act === "reject") {
      x.decision = act === "accept" ? "accepted" : "rejected";
      logEvent("decision", { target: kind, id, decision: x.decision, risk: x.risk, confidence: x.confidence });
      scheduleSave();
      return rerender();
    }
  };
}

const editBox = (kind, id, val) => `<textarea data-edit="${kind}:${id}">${esc(val)}</textarea>
  <div class="ctrl"><button class="btn btn-primary btn-sm" data-act="save" data-kind="${kind}" data-id="${esc(id)}">${esc(t("d.save"))}</button>
  <button class="btn btn-ghost btn-sm" data-act="cancel" data-kind="${kind}" data-id="${esc(id)}">${esc(t("d.cancel"))}</button></div>`;

// ---------- вкладка «Канва» ----------
function tabCanvas(body) {
  const d = D();
  if (!d.canvas) { body.innerHTML = `<div class="empty">${esc(t("cv.empty"))}</div>`; return; }
  body.innerHTML = `
  <div class="head-row"><div><h3 style="margin:0 0 4px">${esc(t("cv.title"))}</h3><p class="small muted" style="margin:0">${esc(t("cv.sub"))}</p></div></div>
  <div class="bmc">${BLOCKS.map((k) => {
    const b = d.canvas[k] || {};
    const unk = b.status === "unknown" && !b.edited;
    const r = blockRisk(k);
    const editing = S.editing === `block:${k}`;
    const txt = b.edited || b.text;
    return `<div class="blk ${k} ${unk ? "unknown" : ""} ${r ? "risk-" + r : ""} ${b.decision ? "d-" + b.decision : ""}">
      <h3>${esc(t("b." + k))}</h3>
      ${editing ? editBox("block", k, txt) : `<div class="bt">${unk ? `<span class="unk">${esc(t("cv.unknown"))}</span>` : `<div>${esc(txt)}</div>`}</div>
        ${!unk && !b.edited ? quoteLine(b.quote) : ""}
        <div class="ctrl">${decisionCtrl("block", k, b.decision)}</div>`}
    </div>`;
  }).join("")}</div>
  ${(d.missing || []).length ? `<div class="panel missing"><h3>${esc(t("cv.missing"))}</h3><ul>${d.missing.map((m) => `<li>${esc(m)}</li>`).join("")}</ul></div>` : ""}`;
  bindDecisions(body);
}

// ---------- вкладка «Гипотезы» ----------
function tabHyp(body) {
  const d = D();
  const hs = d.hypotheses || [];
  if (!hs.length) { body.innerHTML = `<div class="empty">${esc(t("cv.empty"))}</div>`; return; }
  const exps = d.experiments || [];
  const list = [...hs].sort((a, b) => RISKS.indexOf(a.risk) - RISKS.indexOf(b.risk)).filter((h) => S.filter === "all" || h.risk === S.filter);
  body.innerHTML = `
  <div class="head-row"><div><h3 style="margin:0 0 4px">${esc(t("h.title"))}</h3><p class="small muted" style="margin:0">${esc(t("h.sub"))}</p></div></div>
  <div class="filters">${["all", ...RISKS].map((f) => `<button data-f="${f}" class="${S.filter === f ? "on" : ""}">${esc(f === "all" ? t("h.filterAll") : t("risk." + f))} (${f === "all" ? hs.length : hs.filter((h) => h.risk === f).length})</button>`).join("")}</div>
  <div class="hlist">${list.map((h) => {
    const hasExp = exps.some((e) => e.hypothesis === h.id);
    const editing = S.editing === `hyp:${h.id}`;
    return `<article class="hcard r-${h.risk} ${h.decision ? "d-" + h.decision : ""}">
      <div class="top"><span class="chip id">${esc(h.id)}</span><span class="chip">${esc(t("b." + h.block))}</span><span class="chip">${esc(t("type." + h.type))}</span>
        ${riskChip(h.risk)}<span class="chip">${votesHtml(h.votes)} ${esc(t("conf.label", { v: t("conf." + h.confidence) }))}</span>${statusChip(h.status)}</div>
      ${editing ? editBox("hyp", h.id, h.edited || h.statement) : `<p class="stmt">${esc(h.edited || h.statement)}</p>
        <p class="why"><b>${esc(t("h.why"))}:</b> ${esc(h.why)}</p>
        ${quoteLine(h.quote)}
        <div class="meta">${esc(t("basis." + h.basis))} · ${esc(t("h.votes", { v: (h.votes || []).map((v) => t("risk." + v)).join(", ") }))}</div>
        <div class="ctrl">${decisionCtrl("hyp", h.id, h.decision)}
          <span style="flex:1"></span>
          ${hasExp ? `<a class="chip st-testing" href="#/p/${S.project.id}/exp" style="text-decoration:none">${esc(t("h.hasExp"))} →</a>`
            : h.decision !== "rejected" ? `<button class="btn btn-soft btn-sm" data-sugg="${esc(h.id)}" ${S.busy ? "disabled" : ""}>${esc(t("h.suggestExp"))}</button>` : ""}
        </div>`}
    </article>`;
  }).join("")}</div>`;
  bindDecisions(body);
  const base = body.onclick;
  body.onclick = async (e) => {
    const f = e.target.closest("[data-f]");
    if (f) { S.filter = f.dataset.f; return rerender(); }
    const s = e.target.closest("[data-sugg]");
    if (s) return suggestExperiment(s.dataset.sugg, s);
    base(e);
  };
}

async function suggestExperiment(hid, btn) {
  if (S.busy) return;
  const d = D();
  const h = d.hypotheses.find((x) => x.id === hid);
  if (!h) return;
  S.busy = true;
  btn.disabled = true;
  btn.textContent = t("loading");
  try {
    const nums = (d.experiments || []).map((e) => parseInt(String(e.id).slice(1), 10) || 0);
    const next = (nums.length ? Math.max(...nums) : 0) + 1;
    const ex = normExps(await call("experiment_one", P.experiments(textUsed(), [{ ...h, statement: h.edited || h.statement }]), 0.5), [h], next);
    if (!ex.length) throw new Error(t("err.bad_json"));
    d.experiments = [...(d.experiments || []), ex[0]];
    await saveNow();
    S.busy = false;
    rerender();
  } catch (e) {
    S.busy = false;
    toast(t("run.fail", { msg: e.message }));
    rerender();
  }
}

// ---------- вкладка «Эксперименты» ----------
function tabExp(body) {
  const d = D();
  const exps = d.experiments || [];
  if (!exps.length) { body.innerHTML = `<div class="empty">${esc(t(d.hypotheses?.length ? "e.empty" : "cv.empty"))}</div>`; return; }
  const today = new Date().toISOString().slice(0, 10);
  body.innerHTML = `
  <div class="head-row"><div><h3 style="margin:0 0 4px">${esc(t("e.title"))}</h3><p class="small muted" style="margin:0">${esc(t("e.sub"))}</p></div></div>
  <div class="elist">${exps.map((x) => {
    const h = (d.hypotheses || []).find((y) => y.id === x.hypothesis);
    const rec = S.recording === x.id;
    const r = x.result;
    return `<article class="ecard">
      <div class="top"><span class="chip id">${esc(x.id)}</span><span class="chip">${esc(t("e.for", { id: x.hypothesis }))}</span>${h ? riskChip(h.risk) + statusChip(h.status) : ""}<span class="chip">${esc(t("e.cost"))}: ${esc(t("e.cost." + x.cost))}</span></div>
      ${h ? `<p class="small muted" style="margin:0 0 6px">${esc(h.edited || h.statement)}</p>` : ""}
      <dl>
        <dt>${esc(t("e.method"))}</dt><dd>${esc(x.method)}</dd>
        <dt>${esc(t("e.who"))}</dt><dd>${esc(x.who)}</dd>
        <dt>${esc(t("e.measure"))}</dt><dd>${esc(x.measure)}</dd>
        <dt>${esc(t("e.success"))}</dt><dd><b>${esc(x.success)}</b></dd>
        <dt>${esc(t("e.sample"))}</dt><dd>${esc(x.sample)}</dd>
        <dt>${esc(t("e.limits"))}</dt><dd class="muted">${esc(x.limits)}</dd>
      </dl>
      ${r && !rec ? `<div class="result-view"><b>${esc(t("e.result"))} · ${esc(r.date)}</b> — ${statusChip(r.outcome)}
          <p style="margin:6px 0">${esc(r.value)}</p>
          <p class="small muted" style="margin:0">${esc(t("e.sampleActual"))}: ${esc(r.sampleActual)} / ${esc(x.sample)}${r.notes ? " · " + esc(r.notes) : ""}</p>
          ${Number(r.sampleActual) < Number(x.sample) ? `<p class="warn" style="margin:6px 0 0">${esc(t("e.smallSample"))}</p>` : ""}
        </div>` : ""}
      ${rec ? `<form class="result" data-form="${esc(x.id)}">
          <div class="grid">
            <div class="field"><label>${esc(t("e.date"))}</label><input type="date" name="date" value="${esc(r?.date || today)}" required></div>
            <div class="field"><label>${esc(t("e.sampleActual"))}</label><input type="number" name="sampleActual" min="0" value="${esc(r?.sampleActual ?? "")}" required></div>
            <div class="field"><label>${esc(t("e.outcome"))}</label><select name="outcome">${["confirmed", "refuted", "inconclusive"].map((o) => `<option value="${o}" ${r?.outcome === o ? "selected" : ""}>${esc(t("st." + o))}</option>`).join("")}</select></div>
          </div>
          <div class="field"><label>${esc(t("e.value"))}</label><input type="text" name="value" value="${esc(r?.value || "")}" placeholder="${esc(t("e.valuePh"))}" required></div>
          <div class="field"><label>${esc(t("e.notes"))}</label><textarea name="notes" style="min-height:60px">${esc(r?.notes || "")}</textarea></div>
          <div class="ctrl"><button class="btn btn-primary btn-sm" type="submit">${esc(t("e.saveResult"))}</button><button class="btn btn-ghost btn-sm" type="button" data-cancel="1">${esc(t("d.cancel"))}</button></div>
        </form>` : `<div class="ctrl"><button class="btn ${r ? "btn-ghost" : "btn-soft"} btn-sm" data-rec="${esc(x.id)}">${esc(t(r ? "e.editResult" : "e.record"))}</button></div>`}
    </article>`;
  }).join("")}</div>`;
  body.onclick = (e) => {
    const b = e.target.closest("[data-rec]");
    if (b) { S.recording = b.dataset.rec; return rerender(); }
    if (e.target.closest("[data-cancel]")) { S.recording = null; return rerender(); }
  };
  body.onsubmit = (e) => {
    e.preventDefault();
    const f = e.target.closest("[data-form]");
    if (!f) return;
    const x = exps.find((y) => y.id === f.dataset.form);
    const fd = new FormData(f);
    const res = { date: fd.get("date"), sampleActual: Math.max(0, parseInt(fd.get("sampleActual"), 10) || 0), value: String(fd.get("value") || "").trim(), outcome: fd.get("outcome"), notes: String(fd.get("notes") || "").trim(), recordedAt: new Date().toISOString() };
    x.result = res;
    const h = (d.hypotheses || []).find((y) => y.id === x.hypothesis);
    if (h) h.status = res.outcome;
    logEvent("result", { experiment: x.id, hypothesis: x.hypothesis, planned: x.sample, ...res });
    S.recording = null;
    scheduleSave();
    rerender();
  };
}

// ---------- вкладка «Индекс» ----------
function ring(v) {
  const r = 58, c = 2 * Math.PI * r, off = c * (1 - v / 100);
  return `<svg class="ring" viewBox="0 0 140 140" role="img" aria-label="${v}/100">
    <circle cx="70" cy="70" r="${r}" fill="none" stroke="var(--paper-2)" stroke-width="12"/>
    <circle cx="70" cy="70" r="${r}" fill="none" stroke="var(--brand)" stroke-width="12" stroke-linecap="round" stroke-dasharray="${c.toFixed(1)}" stroke-dashoffset="${off.toFixed(1)}" transform="rotate(-90 70 70)"/>
    <text x="70" y="78" text-anchor="middle" font-family="Inter, sans-serif" font-weight="800" font-size="30" fill="var(--ink)">${v}</text></svg>`;
}

function tabIndex(body) {
  const d = D();
  const ix = computeIndex(d);
  if (!ix.hasData) { body.innerHTML = `<div class="empty">${esc(t("cv.empty"))}</div>`; return; }
  const row = (key, val, detail, sub) => `<div class="row"><div><b>${esc(t(key))}</b><div class="small muted">${esc(t(key + ".d"))}</div></div><div class="val">${pct(val)}</div>
    <div class="bar"><i style="width:${Math.round(val * 100)}%"></i></div><div class="small muted" style="grid-column:1/-1">${esc(sub)}</div></div>`;
  const next = [];
  ix.untestedRisky.slice(0, 2).forEach((h) => next.push(t("i.next.h", { id: h.id, s: h.edited || h.statement })));
  if (ix.blocksOk < 9) next.push(t("i.next.c", { n: 9 - ix.blocksOk }));
  if (ix.results && ix.good < ix.results) next.push(t("i.next.e"));
  if (!next.length) next.push(t("i.next.none"));
  body.innerHTML = `
  <div class="two">
    <div class="panel">
      <h3>${esc(t("i.title"))}</h3>
      <p class="small muted">${esc(t("i.sub"))}</p>
      <div class="gauge">${ring(ix.value)}<div><div class="formula">${esc(t("i.formula"))}</div></div></div>
      <div class="comp">
        ${row("i.H", ix.H, "", `${ix.tested} / ${ix.risky}`)}
        ${row("i.C", ix.C, "", `${ix.blocksOk} / 9`)}
        ${row("i.E", ix.E, "", `${ix.good} / ${ix.results}`)}
      </div>
    </div>
    <div class="panel"><h3>${esc(t("i.next"))}</h3><ol style="padding-left:18px;margin:0">${next.map((n) => `<li style="margin-bottom:8px">${esc(n)}</li>`).join("")}</ol></div>
  </div>`;
}

// ---------- вкладка «Исследование» ----------
function tabResearch(body) {
  const p = S.project;
  const d = D();
  const m = computeMetrics(d);
  const metric = (k, v, n) => `<div class="metric"><b>${pct(v)}</b><span>${esc(t(k))}${n != null ? ` · n = ${n}` : ""}</span></div>`;
  body.innerHTML = `
  <div class="two">
    <div class="panel">
      <h3>${esc(t("r.title"))}</h3>
      <p class="small muted">${esc(t("r.sub"))}</p>
      <label class="toggle"><input type="checkbox" id="syn" ${p.synthetic ? "checked" : ""}> ${esc(t("r.synthetic"))}</label>
      <div class="field" style="margin-top:14px"><label for="cl">${esc(t("r.caseLabel"))}</label><input id="cl" type="text" value="${esc(p.case_label)}" placeholder="${esc(t("r.caseLabelPh"))}"></div>
      <p class="small muted">${esc(t("r.model"))}: <code>${esc(d.model || "—")}</code> · ${esc(t("r.counts", { n: S.eventsN }))}</p>
      <div class="btnrow">
        <button class="btn btn-soft btn-sm" id="xj">${esc(t("r.exportJson"))}</button>
        <button class="btn btn-soft btn-sm" id="xh" ${(d.hypotheses || []).length ? "" : "disabled"}>${esc(t("r.exportHyp"))}</button>
        <button class="btn btn-soft btn-sm" id="xe">${esc(t("r.exportEvents"))}</button>
      </div>
    </div>
    <div class="panel">
      <h3>${esc(t("r.metrics"))}</h3>
      <div class="mgrid">
        ${metric("r.m.t1", m.t1, (d.hypotheses || []).length)}
        ${metric("r.m.quotes", m.qf, m.quotesN)}
        ${metric("r.m.agree", m.agree, m.agreeN)}
        ${metric("r.m.accept", m.acc, m.decidedN)}
      </div>
      <p class="small muted" style="margin:0">${esc(t("r.note"))}</p>
    </div>
  </div>`;
  $("#syn").onchange = (e) => { p.synthetic = e.target.checked; logEvent("research_flag", { synthetic: p.synthetic }); scheduleSave(); };
  $("#cl").oninput = (e) => { p.case_label = e.target.value; scheduleSave(); };
  const base = (p.case_label || p.title || "project").replace(/[^\p{L}\p{N}_-]+/gu, "_").slice(0, 40);
  $("#xj").onclick = () => download(`${base}.json`, JSON.stringify({ exported_at: new Date().toISOString(), project: { id: p.id, title: p.title, synthetic: p.synthetic, case_label: p.case_label, lang: p.lang }, index: computeIndex(d), metrics: m, data: d }, null, 2), "application/json");
  $("#xh").onclick = () => {
    const text = textUsed();
    const exps = d.experiments || [];
    const rows = (d.hypotheses || []).map((h) => ({
      case_label: p.case_label, synthetic: p.synthetic, model: d.model || "", id: h.id, block: h.block, type: h.type,
      risk_run1: h.votes?.[0] || "", risk_run2: h.votes?.[1] || "", risk_run3: h.votes?.[2] || "", confidence: h.confidence, basis: h.basis,
      has_quote: h.quote ? 1 : 0, quote_found: h.quote ? (quoteFound(h.quote, text) ? 1 : 0) : "", decision: h.decision || "", status: h.status,
      has_experiment: exps.some((e) => e.hypothesis === h.id) ? 1 : 0, statement: h.statement, edited: h.edited || "",
    }));
    download(`${base}_hypotheses.csv`, toCSV(rows), "text/csv");
  };
  $("#xe").onclick = async () => {
    const { data, error } = await S.sb.from("events").select("created_at,type,payload").eq("project_id", p.id).order("created_at", { ascending: true });
    if (error) return toast(error.message);
    const rows = (data || []).map((e) => ({ case_label: p.case_label, created_at: e.created_at, type: e.type, stage: e.payload?.stage || "", payload: e.payload }));
    if (!rows.length) return toast("0");
    download(`${base}_events.csv`, toCSV(rows), "text/csv");
  };
}

// ---------- запуск ----------
async function start() {
  applyI18n();
  langSwitch($("#langs"), () => route());
  try {
    S.sb = await supabase();
  } catch (e) {
    view.innerHTML = `<div class="center-card"><div class="msg err">${esc(e.message || t("err.config"))}</div></div>`;
    return;
  }
  const { data } = await S.sb.auth.getSession();
  S.session = data.session;
  S.sb.auth.onAuthStateChange((_ev, session) => {
    const was = !!S.session;
    S.session = session;
    if (was !== !!session) { S.project = null; route(); } else renderHeader();
  });
  $("#logout").onclick = async () => { await saveNow(); await S.sb.auth.signOut(); S.project = null; go("#/login"); };
  window.addEventListener("hashchange", route);
  window.addEventListener("beforeunload", () => { if (S.saveTimer) saveNow(); });
  route();
}

start();

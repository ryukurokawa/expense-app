/* 画面部品（文字列テンプレート）と小さな UI ユーティリティ */
import { icon } from "./icons.js";
import { STATUS, yen, parseYmd } from "./domain.js";

export const $ = (s, el = document) => el.querySelector(s);
export const $$ = (s, el = document) => [...el.querySelectorAll(s)];
export const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
export { icon };

/* ---------- 書式 ---------- */
const WD = ["日", "月", "火", "水", "木", "金", "土"];
export function toMs(t) { if (!t) return 0; if (typeof t === "number") return t; if (t.toMillis) return t.toMillis(); if (t instanceof Date) return t.getTime(); if (t.seconds) return t.seconds * 1000; return 0; }
export function fmtDate(s, { year = "auto", wd = false } = {}) {
  if (!s) return "—";
  const d = typeof s === "string" ? parseYmd(s) : new Date(toMs(s));
  const showY = year === true || (year === "auto" && d.getFullYear() !== new Date().getFullYear());
  return `${showY ? d.getFullYear() + "/" : ""}${d.getMonth() + 1}/${d.getDate()}${wd ? `（${WD[d.getDay()]}）` : ""}`;
}
export function fmtDateLong(s) { if (!s) return "—"; const d = parseYmd(s); return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日（${WD[d.getDay()]}）`; }
export function fmtTs(t) {
  const ms = toMs(t); if (!ms) return "—";
  const d = new Date(ms), p = n => String(n).padStart(2, "0");
  return `${d.getFullYear()}/${p(d.getMonth() + 1)}/${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}
export function fmtAgo(t) {
  const ms = toMs(t); if (!ms) return "";
  const s = (Date.now() - ms) / 1000;
  if (s < 60) return "たった今";
  if (s < 3600) return Math.floor(s / 60) + "分前";
  if (s < 86400) return Math.floor(s / 3600) + "時間前";
  if (s < 86400 * 7) return Math.floor(s / 86400) + "日前";
  return fmtDate(new Date(ms));
}
export const fmtMonth = ym => { if (!ym) return ""; const [y, m] = ym.split("-"); return `${y}年${Number(m)}月`; };
export const money = n => `<span class="amt">${yen(n)}</span>`;
export const initials = name => (String(name || "?").trim().replace(/\s+/g, "").slice(0, 1) || "?");
const AVATAR_RE = /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/;
/* プロフィール画像（未設定なら氏名の頭文字）。u は { name, avatar } */
export function avatar(u, cls = "") {
  return u?.avatar && AVATAR_RE.test(u.avatar)
    ? `<img class="avatar ${cls}" src="${u.avatar}" alt="" loading="lazy">`
    : `<span class="avatar ${cls}" aria-hidden="true">${esc(initials(u?.name))}</span>`;
}

/* ---------- 部品 ---------- */
export function statusBadge(st) { const s = STATUS[st] || STATUS.draft; return `<span class="badge t-${s.tone}">${s.label}</span>`; }
export function stateBox({ icon: ic = "inbox", title, body = "", action = "" }) {
  return `<div class="state"><div class="ico">${icon(ic, "lg")}</div><b>${esc(title)}</b>${body ? `<p>${body}</p>` : ""}${action}</div>`;
}
export const loadingBox = (rows = 4) => `<div class="card-body" aria-busy="true" aria-label="読み込み中">${Array.from({ length: rows }, (_, i) => `<div class="skeleton sk-line" style="width:${90 - i * 12}%"></div>`).join("")}</div>`;
export const errorBox = msg => stateBox({ icon: "alertCircle", title: "読み込めませんでした", body: esc(msg), action: `<button class="btn sm" data-action="reload">${icon("refresh", "sm")}再読み込み</button>` });
export function field({ id, label, req = false, hint = "", err = "", html }) {
  return `<div class="field${err ? " invalid" : ""}" data-field="${id}"><label for="${id}">${esc(label)}${req ? `<span class="req">必須</span>` : ""}</label>${html}${hint ? `<span class="hint">${hint}</span>` : ""}<span class="err" id="${id}-err">${esc(err)}</span></div>`;
}
export function options(map, selected, { empty } = {}) {
  const entries = Array.isArray(map) ? map.map(x => Array.isArray(x) ? x : [x, x]) : Object.entries(map);
  return (empty !== undefined ? `<option value="">${esc(empty)}</option>` : "") + entries.map(([v, l]) => `<option value="${esc(v)}"${String(v) === String(selected ?? "") ? " selected" : ""}>${esc(l)}</option>`).join("");
}
export function delta(pct, { invert = false } = {}) {
  if (pct === null || pct === undefined) return `<span class="muted small">前月データなし</span>`;
  const up = pct > 0;
  const cls = pct === 0 ? "" : (up !== invert ? "up" : "down");
  return `<span class="delta ${cls}">${up ? "+" : ""}${pct}%</span>`;
}

/* ---------- トースト ---------- */
export function toast(msg, type = "success") {
  let root = $("#toasts");
  if (!root) { root = document.createElement("div"); root.id = "toasts"; root.className = "toasts"; root.setAttribute("aria-live", "polite"); document.body.appendChild(root); }
  const el = document.createElement("div");
  el.className = "toast " + type;
  el.innerHTML = `${icon(type === "error" ? "alertCircle" : type === "info" ? "info" : "checkCircle", "sm")}<span>${esc(msg)}</span>`;
  root.appendChild(el);
  setTimeout(() => el.remove(), type === "error" ? 7000 : 3500);
}

/* ---------- ダイアログ ---------- */
let dialogDepth = 0;
export function dialog({ title, body = "", fields = "", ok = "OK", cancel = "キャンセル", danger = false, wide = false, validate }) {
  return new Promise(resolve => {
    const host = document.createElement("div");
    const id = "dlg" + (++dialogDepth);
    host.innerHTML = `<div class="scrim"></div><div class="dialog${wide ? " wide" : ""}" role="dialog" aria-modal="true" aria-labelledby="${id}">
      <div class="dialog-head"><h3 id="${id}">${esc(title)}</h3><button class="icon-btn" data-x aria-label="閉じる">${icon("x")}</button></div>
      <form class="dialog-body" novalidate>${body ? `<div>${body}</div>` : ""}${fields}</form>
      <div class="dialog-foot">${cancel ? `<button class="btn" data-x type="button">${esc(cancel)}</button>` : ""}<button class="btn ${danger ? "danger-solid" : "primary"}" data-ok type="button">${esc(ok)}</button></div></div>`;
    document.body.appendChild(host);
    const prevFocus = document.activeElement;
    const close = v => { host.remove(); document.removeEventListener("keydown", onKey, true); dialogDepth--; try { prevFocus && prevFocus.focus(); } catch (e) { } resolve(v); };
    const form = $("form", host);
    const submit = () => {
      const data = Object.fromEntries([...form.elements].filter(e => e.name).map(e => [e.name, e.type === "checkbox" ? e.checked : e.value.trim()]));
      if (validate) { const err = validate(data, form); if (err) return; }
      close(fields ? data : true);
    };
    const onKey = e => { if (e.key === "Escape") { e.stopPropagation(); close(null); } if (e.key === "Enter" && e.target.tagName === "INPUT") { e.preventDefault(); submit(); } };
    document.addEventListener("keydown", onKey, true);
    $$("[data-x]", host).forEach(b => b.onclick = () => close(null));
    $(".scrim", host).onclick = () => close(null);
    $("[data-ok]", host).onclick = submit;
    form.onsubmit = e => { e.preventDefault(); submit(); };
    setTimeout(() => { const f = $("input,textarea,select", form) || $("[data-ok]", host); f && f.focus(); }, 30);
  });
}
export const confirmDialog = (title, body, opts = {}) => dialog({ title, body: body ? esc(body) : "", ...opts }).then(v => !!v);

/* ---------- 領収書ビューア（拡大・回転） ---------- */
export function openViewer({ url, type, name }) {
  const host = document.createElement("div");
  host.className = "viewer"; host.setAttribute("role", "dialog"); host.setAttribute("aria-label", "領収書");
  const isPdf = type === "application/pdf";
  host.innerHTML = `<div class="viewer-bar"><span class="ellipsis">${esc(name || "領収書")}</span><span class="spacer"></span>
    ${isPdf ? "" : `<button class="icon-btn" data-z="-1" aria-label="縮小">${icon("zoomOut")}</button><button class="icon-btn" data-z="1" aria-label="拡大">${icon("zoomIn")}</button><button class="icon-btn" data-rot aria-label="回転">${icon("rotate")}</button>`}
    <a class="icon-btn" href="${esc(url)}" download="${esc(name || "receipt")}" aria-label="ダウンロード">${icon("download")}</a>
    <button class="icon-btn" data-x aria-label="閉じる">${icon("x")}</button></div>
    <div class="viewer-stage">${isPdf ? `<iframe src="${esc(url)}" title="領収書PDF"></iframe>` : `<img src="${esc(url)}" alt="領収書">`}</div>`;
  document.body.appendChild(host);
  let z = 1, r = 0;
  const img = $("img", host);
  const apply = () => { if (img) img.style.transform = `scale(${z}) rotate(${r}deg)`; };
  $$("[data-z]", host).forEach(b => b.onclick = () => { z = Math.min(4, Math.max(.5, z + Number(b.dataset.z) * .5)); apply(); });
  const rot = $("[data-rot]", host); if (rot) rot.onclick = () => { r = (r + 90) % 360; apply(); };
  const close = () => { host.remove(); document.removeEventListener("keydown", onKey, true); };
  const onKey = e => { if (e.key === "Escape") { e.stopPropagation(); close(); } };
  document.addEventListener("keydown", onKey, true);
  $("[data-x]", host).onclick = close;
  $("[data-x]", host).focus();
}

/* ---------- グラフ（SVG） ---------- */
/* 月別の縦棒グラフ。items: [{label, value, current, href}] */
export function barChart(items, { height = 220, unit = "円" } = {}) {
  if (!items.length) return "";
  const W = 640, H = height, padL = 52, padB = 26, padT = 12;
  const max = Math.max(1, ...items.map(i => i.value));
  const step = niceStep(max / 4);
  const top = Math.ceil(max / step) * step;
  const bw = (W - padL) / items.length;
  const y = v => padT + (H - padT - padB) * (1 - v / top);
  let g = "";
  for (let v = 0; v <= top; v += step) g += `<line class="grid-line" x1="${padL}" x2="${W}" y1="${y(v)}" y2="${y(v)}"/><text x="${padL - 8}" y="${y(v) + 4}" text-anchor="end">${shortYen(v)}</text>`;
  const bars = items.map((it, i) => {
    const x = padL + i * bw + bw * .22, w = bw * .56, h = Math.max(it.value ? 2 : 0, (H - padT - padB) - (y(it.value) - padT));
    const rect = `<rect class="bar${it.current ? " cur" : ""}" x="${x}" y="${y(0) - h}" width="${w}" height="${h}" rx="2"><title>${esc(it.label)}：${yen(it.value)}</title></rect>`;
    return `${it.href ? `<a href="${esc(it.href)}" aria-label="${esc(it.label)} ${yen(it.value)}">${rect}</a>` : rect}<text x="${x + w / 2}" y="${H - 8}" text-anchor="middle">${esc(it.label)}</text>`;
  }).join("");
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="月別の金額（${unit}）">${g}${bars}</svg>`;
}
function niceStep(x) { const p = Math.pow(10, Math.floor(Math.log10(Math.max(1, x)))); const m = x / p; return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10) * p; }
export function shortYen(v) { if (v >= 100000000) return (v / 100000000).toFixed(1).replace(/\.0$/, "") + "億"; if (v >= 10000) return (v / 10000).toFixed(v >= 100000 ? 0 : 1).replace(/\.0$/, "") + "万"; return String(v); }
/* 横棒（内訳）。items: [{label, value, sub, href}] */
export function hbars(items, { empty = "データがありません" } = {}) {
  if (!items.length) return stateBox({ icon: "chart", title: empty });
  const max = Math.max(1, ...items.map(i => i.value));
  const total = items.reduce((a, i) => a + i.value, 0) || 1;
  return `<div class="hbars">${items.map(it => {
    const tag = it.href ? "a" : "div";
    return `<${tag} class="hbar"${it.href ? ` href="${esc(it.href)}"` : ""}><span class="hbar-name" title="${esc(it.label)}">${esc(it.label)}</span>
      <span class="hbar-track"><span class="hbar-fill" style="width:${(it.value / max * 100).toFixed(1)}%;display:block"></span></span>
      <span class="hbar-val amt">${yen(it.value)}<small>${Math.round(it.value / total * 1000) / 10}%${it.sub ? "・" + esc(it.sub) : ""}</small></span></${tag}>`;
  }).join("")}</div>`;
}

/* ---------- 並び替え ---------- */
export function sortRows(rows, key, dir, getters) {
  const g = getters[key]; if (!g) return rows;
  const m = dir === "asc" ? 1 : -1;
  return [...rows].sort((a, b) => { const x = g(a), y = g(b); return (x > y ? 1 : x < y ? -1 : 0) * m; });
}
export function th(label, key, sort, cls = "") {
  if (!key) return `<th class="${cls}">${esc(label)}</th>`;
  const on = sort.key === key;
  return `<th class="${cls}" aria-sort="${on ? (sort.dir === "asc" ? "ascending" : "descending") : "none"}"><button class="sort" data-sort="${key}">${esc(label)}${icon(on ? (sort.dir === "asc" ? "chevronUp" : "chevronDown") : "sort", "sm")}</button></th>`;
}

/* ---------- ダウンロード ---------- */
export function downloadText(filename, text, type = "text/csv;charset=utf-8") {
  const blob = text instanceof Blob ? text : new Blob([text], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a"); a.href = url; a.download = filename; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

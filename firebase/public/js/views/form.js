/* 経費申請・交通費申請のフォーム（複数明細・領収書の撮影・下書き保存） */
import { S, saveClaim, uploadReceipt, receiptUrl, newClaimId, loadComments, errMsg, today } from "../store.js";
import * as D from "../domain.js";
import { esc, icon, options, toast, confirmDialog, openViewer, stateBox, loadingBox, fmtDate, $, $$ } from "./kit.js";
import { allClaims, go } from "./common.js";

let F = null; // { key, draft, prev, errors, busy, uploading:Set, dirty }
const lid = () => "l" + Math.random().toString(36).slice(2, 9);
function blankLine(kind, from) {
  const t = today();
  if (kind === "transport") return { id: lid(), date: t, dates: [t], from: from?.from || "", to: from?.to || "", mode: from?.mode || "train", trip: from?.trip || "round", fare: from?.fare ?? null, amount: 0, purpose: from?.purpose || "", receiptId: null, receiptName: null, receiptType: null, note: "" };
  return { id: lid(), date: t, category: from?.category || "", amount: null, taxRate: "10", amount8: 0, payee: "", purpose: from?.purpose || "", payMethod: from?.payMethod || "cash", invoiceNo: "", receiptId: null, receiptName: null, receiptType: null, note: "" };
}
function init(p) {
  const key = (p.id || "new") + "|" + (p.kind || "");
  if (F && F.key === key) return true;
  if (p.id) {
    const c = S.claims.get(p.id);
    if (!c) return false;
    if (c.owner !== S.uid || !D.editableByOwner(c.status)) { F = { key, blocked: c }; return true; }
    loadComments(c.id).then(list => { if (F && F.key === key) { F.comments = list; if (list.length) redraw(); } }).catch(() => { });
    F = { key, prev: c, comments: [], draft: JSON.parse(JSON.stringify({ id: c.id, kind: c.kind, transportType: c.transportType || "business", departmentId: c.departmentId || "", title: c.title || "", desiredPayDate: c.desiredPayDate || "", note: c.note || "", lines: c.lines || [] })), errors: { lines: [] }, uploading: new Set(), dirty: false };
  } else {
    const kind = p.kind === "transport" ? "transport" : "expense";
    F = { key, prev: null, draft: { id: newClaimId(), kind, transportType: "business", departmentId: S.me?.departmentId || "", title: "", desiredPayDate: "", note: "", lines: [blankLine(kind)] }, errors: { lines: [] }, uploading: new Set(), dirty: false };
  }
  return true;
}
window.addEventListener("beforeunload", e => { if (F?.dirty) { e.preventDefault(); e.returnValue = ""; } });

export const claimForm = {
  live: false, narrow: true,
  title: p => p.id ? "申請の編集" : p.kind === "transport" ? "交通費申請" : "新規経費申請",
  crumb: p => p.id ? `<a href="#/claim/${esc(p.id)}">申請の詳細</a>${icon("chevronRight", "sm")}` : "",
  refresh(p) { if (!F || F.key !== ((p.id || "new") + "|" + (p.kind || ""))) { const el = $("#view"); el.innerHTML = this.render(p); this.mount(el, p); } },
  leave() { const v = $("#view"); if (v) { v.oninput = null; v.onchange = null; } if (F && !F.dirty) F = null; },
  render(p) {
    if (!S.loaded.departments || (p.id && !S.loaded.claims)) return `<section class="card">${loadingBox(6)}</section>`;
    if (!init(p)) return `<section class="card">${stateBox({ icon: "alertCircle", title: "申請が見つかりません", action: `<a class="btn" href="#/history">申請履歴へ</a>` })}</section>`;
    if (F.blocked) return `<section class="card">${stateBox({ icon: "lock", title: "この申請は編集できません", body: `「${D.STATUS[F.blocked.status].label}」の申請は変更できません。承認待ちの場合は取り下げてから修正してください。`, action: `<a class="btn" href="#/claim/${esc(F.blocked.id)}">詳細を開く</a>` })}</section>`;
    document.body.classList.add("has-summary");
    return formHtml();
  },
  mount(root) { if (F && !F.blocked) bind(root); },
};

function formHtml() {
  const d = F.draft, e = F.errors, tr = d.kind === "transport";
  const depts = S.departments.filter(x => x.active || x.id === d.departmentId);
  const cyc = D.nextCycle(today(), S.settings);
  const prevSt = F.prev?.status;
  return `
  <div class="page-head"><div><h2>${F.prev ? "申請の編集" : tr ? "交通費申請" : "経費申請"}</h2>
    <p>${tr ? "電車・バスなどの区間ごとに入力します。同じ区間を複数日まとめて申請できます。" : "1回の申請に最大" + D.MAX_LINES + "件の明細をまとめられます。領収書はカメラで撮影して添付できます。"}</p></div>
    ${!F.prev ? `<div class="seg" role="group" aria-label="申請の種類"><button aria-pressed="${!tr}" data-kind="expense">${icon("receipt", "sm")}経費</button><button aria-pressed="${tr}" data-kind="transport">${icon("train", "sm")}交通費</button></div>` : ""}</div>
  ${prevSt === "returned" && F.prev.decisionComment ? `<div class="alert warn">${icon("undo")}<div class="grow"><b>差し戻し理由</b><div style="white-space:pre-wrap">${esc(F.prev.decisionComment)}</div></div></div>` : ""}
  ${claimComments()}
  ${e.form ? `<div class="alert danger" role="alert">${icon("alertCircle")}<div class="grow">${esc(e.form)}</div></div>` : ""}
  <div class="alert info">${icon("calendarClock")}<div class="grow">${fmtDate(cyc.closing, { wd: true })}締め分は <b>${fmtDate(cyc.payDate, { wd: true })}</b> に精算予定です（締め日まであと${cyc.daysToClosing}日）。</div></div>
  <section class="card"><div class="card-head"><h3>申請の情報</h3></div><div class="card-body form">
    <div class="row">
      <div class="field${e.departmentId ? " invalid" : ""}"><label for="fDept">所属事業部<span class="req">必須</span></label><select id="fDept" data-k="departmentId">${options(depts.map(x => [x.id, x.name]), d.departmentId, { empty: "選択してください" })}</select><span class="hint">費用を負担する事業部を選びます</span><span class="err">${esc(e.departmentId || "")}</span></div>
      ${tr ? `<div class="field${e.transportType ? " invalid" : ""}"><span class="label">区分<span class="req">必須</span></span><div class="radio-cards">${Object.entries(D.TRANSPORT_TYPES).map(([k, l]) => `<label><input type="radio" name="ttype" value="${k}" data-k="transportType"${d.transportType === k ? " checked" : ""}>${l}</label>`).join("")}</div><span class="err">${esc(e.transportType || "")}</span></div>`
      : `<div class="field"><label for="fTitle">件名</label><input type="text" id="fTitle" data-k="title" maxlength="100" value="${esc(d.title)}" placeholder="例：11月 大阪出張"><span class="hint">任意。未入力の場合は最初の明細の目的を表示します</span></div>`}
    </div>
    ${tr ? `<div class="field"><label for="fTitle">件名</label><input type="text" id="fTitle" data-k="title" maxlength="100" value="${esc(d.title)}" placeholder="例：11月 現場への移動"></div>` : ""}
    <div class="row">
      <div class="field"><label for="fWant">精算希望日</label><input type="date" id="fWant" data-k="desiredPayDate" value="${esc(d.desiredPayDate)}" min="${today()}"><span class="hint">急ぎの場合のみ。通常は定期の精算日に支払われます</span></div>
      <div class="field"><label for="fNote">備考</label><input type="text" id="fNote" data-k="note" maxlength="1000" value="${esc(d.note)}" placeholder="承認者への連絡事項（任意）"></div>
    </div></div></section>
  <div class="stack" id="lines">${d.lines.map((l, i) => tr ? transportLine(l, i) : expenseLine(l, i)).join("")}</div>
  ${d.lines.length < D.MAX_LINES ? `<button class="btn block" data-add style="height:44px;border-style:dashed">${icon("plus", "sm")}明細を追加（${d.lines.length}/${D.MAX_LINES}）</button>` : `<p class="hint">明細は${D.MAX_LINES}件までです。続きは別の申請にしてください。</p>`}
  <div class="summary-bar"><div class="total"><small>合計（${d.lines.length}明細）</small><b id="sumTotal">${D.yen(D.claimTotal(d))}</b></div><span class="spacer"></span>
    <button class="btn" data-save ${F.busy ? "disabled" : ""}>${icon("save", "sm")}下書き保存</button>
    <button class="btn primary" data-submit ${F.busy ? "disabled" : ""}>${F.busy === "submit" ? `<span class="spin"></span>送信中…` : `${icon("send", "sm")}${prevSt === "returned" || prevSt === "withdrawn" ? "再申請する" : "申請する"}`}</button></div>`;
}
const le = (i, k) => (F.errors.lines[i] || {})[k] || "";
const fld = (i, k, label, html, { req = false, hint = "" } = {}) => `<div class="field${le(i, k) ? " invalid" : ""}"><label for="l${i}-${k}">${label}${req ? `<span class="req">必須</span>` : ""}</label>${html}${hint ? `<span class="hint">${hint}</span>` : ""}<span class="err">${esc(le(i, k))}</span></div>`;
const inp = (i, k, v, attrs = "") => `<input id="l${i}-${k}" data-l="${i}" data-k="${k}" value="${esc(v ?? "")}" ${attrs}>`;
function lineHead(l, i, label) {
  const bad = Object.keys(F.errors.lines[i] || {}).length;
  return `<div class="line-head"><b>${label} ${i + 1}</b>${bad ? `<span class="tag danger">入力を確認</span>` : ""}<span class="amt" data-lamt="${i}">${D.yen(l.amount || 0)}</span>
    <button class="icon-btn" data-dup="${i}" aria-label="明細${i + 1}を複製" title="複製">${icon("copy", "sm")}</button>
    ${F.draft.lines.length > 1 ? `<button class="icon-btn" data-del="${i}" aria-label="明細${i + 1}を削除" title="削除">${icon("trash", "sm")}</button>` : ""}</div>`;
}
/* 申請全体へのコメント（編集時） */
function claimComments() {
  const list = (F.comments || []).filter(x => !x.lineId);
  if (!list.length) return "";
  return `<div class="alert info">${icon("message")}<div class="grow"><b>申請へのコメント</b>${list.slice(-3).map(x => `<div style="margin-top:4px"><b>${esc(x.authorName)}</b>：${esc(x.body)}</div>`).join("")}</div></div>`;
}
/* 明細へのコメント（編集時、その明細の上に表示） */
function lineComments(l) {
  const list = (F.comments || []).filter(x => x.lineId && x.lineId === l.id);
  if (!list.length) return "";
  return `<div class="alert warn">${icon("message")}<div class="grow">${list.map(x => `<div><b>${esc(x.authorName)}</b>：${esc(x.body)}</div>`).join("")}</div></div>`;
}
function expenseLine(l, i) {
  const cats = S.settings.categories.map(c => c.name); if (l.category && !cats.includes(l.category)) cats.push(l.category);
  const needRc = D.needsReceipt(l, "expense", S.settings);
  return `<section class="line${Object.keys(F.errors.lines[i] || {}).length ? " has-error" : ""}" data-line="${i}">${lineHead(l, i, "明細")}<div class="line-body">${lineComments(l)}
    <div class="row r3">
      ${fld(i, "date", "利用日", inp(i, "date", l.date, `type="date" max="${today()}"`), { req: true })}
      ${fld(i, "category", "経費カテゴリ", `<select id="l${i}-category" data-l="${i}" data-k="category">${options(cats, l.category, { empty: "選択してください" })}</select>`, { req: true })}
      ${fld(i, "amount", "利用金額（税込）", `<div class="input-affix"><span class="pre">¥</span>${inp(i, "amount", l.amount ?? "", `type="text" inputmode="numeric" class="amount" autocomplete="off" placeholder="0"`)}</div>`, { req: true })}
    </div>
    <div class="row">
      ${fld(i, "payee", "支払先", inp(i, "payee", l.payee, `type="text" maxlength="100" placeholder="例：○○商店、JR西日本" autocomplete="off"`), { req: true })}
      ${fld(i, "payMethod", "支払方法", `<select id="l${i}-payMethod" data-l="${i}" data-k="payMethod">${options(D.PAY_METHODS, l.payMethod)}</select>`, { req: true })}
    </div>
    ${fld(i, "purpose", "利用目的", `<textarea id="l${i}-purpose" data-l="${i}" data-k="purpose" maxlength="500" rows="2" placeholder="例：A社との打ち合わせ（先方2名・当社1名）">${esc(l.purpose)}</textarea>`, { req: true })}
    <details${l.invoiceNo || l.taxRate !== "10" || l.note ? " open" : ""}><summary class="small muted" style="cursor:pointer">税率・インボイス番号・メモ</summary><div class="form" style="margin-top:12px">
      <div class="row r3">
        ${fld(i, "taxRate", "消費税率", `<select id="l${i}-taxRate" data-l="${i}" data-k="taxRate">${options(D.TAX, l.taxRate || "10")}</select>`)}
        ${l.taxRate === "mix" ? fld(i, "amount8", "うち8%対象（税込）", inp(i, "amount8", l.amount8 || "", `type="text" inputmode="numeric" class="amount"`)) : "<div></div>"}
        ${fld(i, "invoiceNo", "インボイス登録番号", inp(i, "invoiceNo", l.invoiceNo, `type="text" maxlength="14" placeholder="T1234567890123" autocomplete="off"`))}
      </div>
      ${fld(i, "note", "明細のメモ", inp(i, "note", l.note, `type="text" maxlength="300" placeholder="任意"`))}</div></details>
    ${receiptField(l, i, needRc)}
  </div></section>`;
}
function transportLine(l, i) {
  const dates = l.dates?.length ? l.dates : [l.date];
  const needRc = D.needsReceipt(l, "transport", S.settings);
  return `<section class="line${Object.keys(F.errors.lines[i] || {}).length ? " has-error" : ""}" data-line="${i}">${lineHead(l, i, "区間")}<div class="line-body">${lineComments(l)}
    <div class="field${le(i, "date") ? " invalid" : ""}"><span class="label">利用日<span class="req">必須</span></span>
      <div class="dates">${dates.map(d => `<span class="tag">${fmtDate(d, { wd: true })}${dates.length > 1 ? `<button data-rmdate="${i}|${d}" aria-label="${d}を外す">${icon("x", "sm")}</button>` : ""}</span>`).join("")}</div>
      <div class="inline"><input type="date" id="l${i}-adddate" max="${today()}" style="width:auto" aria-label="追加する利用日"><button class="btn sm" data-adddate="${i}">${icon("plus", "sm")}日付を追加</button></div>
      <span class="hint">同じ区間を複数日利用した場合は日付を追加します（${dates.length}日分）</span><span class="err">${esc(le(i, "date"))}</span></div>
    <div class="row" style="grid-template-columns:1fr auto 1fr;align-items:end">
      ${fld(i, "from", "出発地", inp(i, "from", l.from, `type="text" maxlength="60" placeholder="例：博多駅"`), { req: true })}
      <button class="icon-btn" data-swap="${i}" aria-label="出発地と到着地を入れ替え" style="margin-bottom:${le(i, "from") || le(i, "to") ? "22px" : "1px"}">${icon("swap")}</button>
      ${fld(i, "to", "到着地", inp(i, "to", l.to, `type="text" maxlength="60" placeholder="例：天神駅"`), { req: true })}
    </div>
    <div class="row r3">
      ${fld(i, "mode", "交通機関", `<select id="l${i}-mode" data-l="${i}" data-k="mode">${options(D.TRANSIT_MODES, l.mode)}</select>`, { req: true })}
      <div class="field"><span class="label">片道・往復<span class="req">必須</span></span><div class="radio-cards">${Object.entries(D.TRIP).map(([k, v]) => `<label><input type="radio" name="trip${i}" value="${k}" data-l="${i}" data-k="trip"${l.trip === k ? " checked" : ""}>${v}</label>`).join("")}</div></div>
      ${fld(i, "fare", "片道の運賃", `<div class="input-affix"><span class="pre">¥</span>${inp(i, "fare", l.fare ?? "", `type="text" inputmode="numeric" class="amount" placeholder="0"`)}</div>`, { req: true, hint: `<span data-calc="${i}">${calcText(l)}</span>` })}
    </div>
    ${fld(i, "purpose", "利用目的", inp(i, "purpose", l.purpose, `type="text" maxlength="300" placeholder="例：○○現場の打ち合わせ"`), { req: true })}
    ${receiptField(l, i, needRc, true)}
  </div></section>`;
}
const calcText = l => `${D.yen(l.fare || 0)} × ${l.trip === "round" ? "往復2" : "片道1"} × ${(l.dates?.length || 1)}日 ＝ ${D.yen(D.transportAmount(l))}`;
function receiptField(l, i, need, transport = false) {
  const up = F.uploading.has(i);
  return `<div class="field${le(i, "receipt") ? " invalid" : ""}"><span class="label">領収書・レシート${need ? `<span class="req">必須</span>` : `<span class="muted small">${transport ? "（タクシー・飛行機などは添付してください）" : "任意"}</span>`}</span>
    <div class="receipt-box">
      ${l.receiptId ? `<button type="button" class="receipt-thumb" data-viewrc="${i}" aria-label="領収書を拡大">${icon(l.receiptType === "application/pdf" ? "file" : "receipt", "lg")}</button><div class="cell-main"><b>${esc(l.receiptName || "添付済み")}</b><span>押すと拡大表示</span></div>` : ""}
      ${up ? `<span class="inline muted"><span class="spin" style="width:14px;height:14px;border:2px solid currentColor;border-right-color:transparent;border-radius:50%;display:inline-block;animation:spin .7s linear infinite"></span>アップロード中…</span>` : `
      <label class="btn sm">${icon("camera", "sm")}${l.receiptId ? "撮り直す" : "撮影する"}<input type="file" accept="image/*" capture="environment" data-rcfile="${i}" class="sr-only"></label>
      <label class="btn sm">${icon("paperclip", "sm")}ファイルを選択<input type="file" accept="image/jpeg,image/png,image/webp,image/heic,application/pdf" data-rcfile="${i}" class="sr-only"></label>
      ${l.receiptId ? `<button type="button" class="btn ghost sm" data-rmrc="${i}">外す</button>` : ""}`}
    </div><span class="hint">写真は自動で縮小し、位置情報などを取り除いて保存します。PDFは700KBまで。</span><span class="err">${esc(le(i, "receipt"))}</span></div>`;
}

/* ---------- 入力の反映（再描画せずに値を取り込む） ---------- */
function readInput(el) {
  const k = el.dataset.k; if (!k) return;
  const d = F.draft; F.dirty = true;
  if (el.dataset.l === undefined) { d[k] = el.value; return; }
  const i = Number(el.dataset.l), l = d.lines[i];
  if (k === "amount" || k === "amount8" || k === "fare") {
    const v = el.value === "" ? null : D.parseYen(el.value);
    l[k] = v === null ? (el.value === "" ? null : NaN) : v;
  } else l[k] = el.value;
  if (k === "date" && d.kind === "transport") l.dates = [el.value];
  if (d.kind === "transport") { l.amount = D.transportAmount(l); const c = $(`[data-calc="${i}"]`); if (c) c.textContent = calcText(l); }
  const la = $(`[data-lamt="${i}"]`); if (la) la.textContent = D.yen(Number.isFinite(l.amount) ? l.amount : 0);
  $("#sumTotal").textContent = D.yen(D.sumInt(d.lines, x => Number.isSafeInteger(x.amount) ? x.amount : 0));
}
function redraw() { const el = $("#view"); el.innerHTML = formHtml(); bind(el); }
function bind(root) {
  root.oninput = e => { if (e.target.matches("[data-k]") && e.target.type !== "radio") readInput(e.target); };
  root.onchange = e => {
    const t = e.target;
    if (t.matches("[data-k]")) { readInput(t); if (["taxRate", "trip", "category", "mode"].includes(t.dataset.k) || t.type === "radio") redraw(); }
    if (t.matches("[data-rcfile]")) onFile(t);
    if (t.matches("input[data-k=amount],input[data-k=fare],input[data-k=amount8]") && Number.isSafeInteger(F.draft.lines[t.dataset.l]?.[t.dataset.k])) t.value = D.yenPlain(F.draft.lines[t.dataset.l][t.dataset.k]);
  };
  $$("[data-kind]", root).forEach(b => b.onclick = async () => {
    if (b.dataset.kind === F.draft.kind) return;
    if (F.dirty && !await confirmDialog("入力中の内容を破棄しますか？", "申請の種類を切り替えると、入力した明細は消えます。", { ok: "切り替える", danger: true })) return;
    F = null; go(b.dataset.kind === "transport" ? "#/new/transport" : "#/new");
  });
  const add = $("[data-add]", root); if (add) add.onclick = () => { const last = F.draft.lines[F.draft.lines.length - 1]; F.draft.lines.push(blankLine(F.draft.kind, F.draft.kind === "transport" ? last : { category: last?.category, payMethod: last?.payMethod })); F.dirty = true; redraw(); setTimeout(() => $(`[data-line="${F.draft.lines.length - 1}"] input`)?.focus(), 30); };
  $$("[data-dup]", root).forEach(b => b.onclick = () => { const i = Number(b.dataset.dup); if (F.draft.lines.length >= D.MAX_LINES) return toast(`明細は${D.MAX_LINES}件までです`, "error"); const c = { ...JSON.parse(JSON.stringify(F.draft.lines[i])), id: lid(), receiptId: null, receiptName: null, receiptType: null }; F.draft.lines.splice(i + 1, 0, c); F.dirty = true; redraw(); });
  $$("[data-del]", root).forEach(b => b.onclick = async () => { const i = Number(b.dataset.del); if (!await confirmDialog(`明細${i + 1}を削除しますか？`, "", { ok: "削除", danger: true })) return; F.draft.lines.splice(i, 1); F.errors.lines.splice(i, 1); F.dirty = true; redraw(); });
  $$("[data-swap]", root).forEach(b => b.onclick = () => { const l = F.draft.lines[b.dataset.swap]; [l.from, l.to] = [l.to, l.from]; F.dirty = true; redraw(); });
  $$("[data-adddate]", root).forEach(b => b.onclick = () => {
    const i = Number(b.dataset.adddate), v = $(`#l${i}-adddate`).value, l = F.draft.lines[i];
    if (!D.isDateStr(v)) return toast("追加する日付を選んでください", "error");
    if (v > today()) return toast("未来の日付は追加できません", "error");
    const ds = new Set(l.dates?.length ? l.dates : [l.date]); ds.add(v);
    l.dates = [...ds].sort(); l.date = l.dates[0]; l.amount = D.transportAmount(l); F.dirty = true; redraw();
  });
  $$("[data-rmdate]", root).forEach(b => b.onclick = () => { const [i, d] = b.dataset.rmdate.split("|"); const l = F.draft.lines[i]; l.dates = l.dates.filter(x => x !== d); l.date = l.dates[0]; l.amount = D.transportAmount(l); F.dirty = true; redraw(); });
  $$("[data-rmrc]", root).forEach(b => b.onclick = () => { Object.assign(F.draft.lines[b.dataset.rmrc], { receiptId: null, receiptName: null, receiptType: null }); F.dirty = true; redraw(); });
  $$("[data-viewrc]", root).forEach(b => b.onclick = async () => { try { const r = await receiptUrl(F.draft.lines[b.dataset.viewrc].receiptId); r ? openViewer(r) : toast("領収書を読み込めませんでした", "error"); } catch (e) { toast("領収書を読み込めませんでした", "error"); } });
  $("[data-save]", root).onclick = () => save(false);
  $("[data-submit]", root).onclick = () => save(true);
}
async function onFile(input) {
  const i = Number(input.dataset.rcfile), f = input.files[0]; if (!f) return;
  F.uploading.add(i); redraw();
  try {
    const r = await uploadReceipt(f, F.draft.id);
    Object.assign(F.draft.lines[i], { receiptId: r.receiptId, receiptName: r.receiptName, receiptType: r.receiptType });
    F.dirty = true;
    if (F.errors.lines[i]) delete F.errors.lines[i].receipt;
    toast(r.duplicate ? "添付しました。同じ領収書が以前にも添付されています。二重申請でないか確認してください" : "領収書を添付しました", r.duplicate ? "info" : "success");
  } catch (e) { toast(errMsg(e), "error"); }
  finally { F.uploading.delete(i); redraw(); }
}
async function save(submit) {
  if (F.busy) return;
  if (F.uploading.size) return toast("領収書のアップロードが終わるまでお待ちください", "error");
  const d = F.draft;
  d.lines.forEach(l => { if (d.kind === "transport") { if (!l.dates?.length) l.dates = [l.date]; l.date = [...l.dates].sort()[0]; l.amount = D.transportAmount(l); } else { if (l.amount === null) l.amount = 0; if (l.taxRate !== "mix") l.amount8 = 0; if (l.invoiceNo) l.invoiceNo = l.invoiceNo.toUpperCase(); } });
  const v = D.validateClaim(d, S.settings, { full: submit, today: today() });
  F.errors = v.errors;
  if (!v.ok) {
    redraw();
    toast("入力内容を確認してください", "error");
    const first = $(".field.invalid input, .field.invalid select, .field.invalid textarea"); first && first.focus();
    return;
  }
  if (submit) {
    const dup = D.findDuplicates(d, allClaims().filter(c => c.owner === S.uid));
    if (dup.length && !await confirmDialog("二重申請の可能性があります", `明細${dup.map(x => x.index + 1).join("・")}と同じ利用日・金額・支払先の明細が、申請 ${dup.map(x => x.claim.no).join("、")} にあります。このまま申請しますか？`, { ok: "申請する" })) return;
    if (!S.me?.departmentId && !d.departmentId) return;
  }
  F.busy = submit ? "submit" : "save"; redraw();
  try {
    const r = await saveClaim(d, F.prev, submit);
    F.dirty = false;
    toast(submit ? "申請しました。承認されると通知が届きます" : "下書きを保存しました");
    const id = r.id; F = null;
    go(`#/claim/${id}?from=history`);
  } catch (e) { F.busy = false; redraw(); toast(errMsg(e), "error"); }
}

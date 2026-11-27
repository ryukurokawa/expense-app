/* 申請一覧：経費申請管理・交通費管理（管理者）、承認待ち、申請履歴（本人） */
import { S, userName, deptName, actor, bulkTransition, errMsg, isAdmin } from "../store.js";
import * as D from "../domain.js";
import { esc, icon, options, toast, dialog, $, $$, csvDownload } from "./kit.js";
import { allClaims, myClaims, pendingForMe, claimTable, bindTable, matchText, sumTotal, claimTitle, kindLabel, periodLabel, isLongPending, submittedDate, ageDays } from "./common.js";

/* 状態タブ */
const TABS_ADMIN = [["all", "すべて"], ["submitted", "承認待ち"], ["approved", "承認済み"], ["scheduled", "支払予定"], ["paid", "精算済み"], ["returned", "差し戻し"], ["rejected", "却下"], ["withdrawn", "取り下げ"]];
const TABS_MINE = [["all", "すべて"], ["draft", "下書き"], ["submitted", "承認待ち"], ["returned", "差し戻し"], ["approved", "承認済み"], ["scheduled", "支払予定"], ["paid", "精算済み"], ["rejected", "却下"], ["withdrawn", "取り下げ"]];

function makeFilterState() { return { tab: "all", q: "", dept: "", user: "", type: "", from: "", to: "", sort: { key: "submitted", dir: "desc" }, sel: [], key: "" }; }
function applyParams(st, p) {
  const key = JSON.stringify(p);
  if (st.key === key) return;
  Object.assign(st, makeFilterState(), { key });
  if (p.status) st.tab = p.status;
  if (p.dept !== undefined) st.dept = p.dept;
  if (p.user) st.user = p.user;
  if (p.month) { st.from = p.month + "-01"; st.to = p.month + "-31"; }
  if (p.type) st.type = p.type;
}
function filterList(list, st, { useTab = true } = {}) {
  return list.filter(c => (!useTab || st.tab === "all" || c.status === st.tab)
    && (!st.dept || (c.departmentId || "") === st.dept)
    && (!st.user || c.owner === st.user)
    && (!st.type || c.transportType === st.type)
    && (!st.from || (c.lastDate || "") >= st.from)
    && (!st.to || (c.firstDate || "") <= st.to)
    && matchText(c, st.q));
}
function tabsHtml(tabs, list, st) {
  return `<div class="tabs" role="tablist">${tabs.map(([k, l]) => { const n = k === "all" ? list.length : list.filter(c => c.status === k).length; if (k !== "all" && k !== st.tab && !n && ["withdrawn", "rejected", "draft"].includes(k)) return ""; return `<button role="tab" data-tab="${k}" aria-selected="${st.tab === k}">${l}<span class="badge plain t-neutral" style="height:18px;padding:0 6px">${n}</span></button>`; }).join("")}</div>`;
}
function toolbar(st, { users = true, transport = false, dept = true } = {}) {
  const people = [...S.users.values()].filter(u => u.status !== "pending").sort((a, b) => String(a.name).localeCompare(b.name, "ja"));
  return `<div class="toolbar">
    <label class="search grow">${icon("search", "sm")}<input type="search" id="fq" placeholder="申請番号・申請者・支払先・目的で検索" value="${esc(st.q)}" aria-label="検索" style="width:100%"></label>
    ${dept ? `<select id="fdept" aria-label="事業部">${options(S.departments.map(d => [d.id, d.name]), st.dept, { empty: "すべての事業部" })}</select>` : ""}
    ${users ? `<select id="fuser" aria-label="従業員">${options(people.map(u => [u.id, u.name]), st.user, { empty: "すべての従業員" })}</select>` : ""}
    ${transport ? `<select id="ftype" aria-label="区分">${options(D.TRANSPORT_TYPES, st.type, { empty: "通勤・業務すべて" })}</select>` : ""}
    <input type="date" id="ffrom" value="${esc(st.from)}" aria-label="利用日（から）"><span class="muted">〜</span><input type="date" id="fto" value="${esc(st.to)}" aria-label="利用日（まで）">
    ${st.q || st.dept || st.user || st.from || st.to || st.type ? `<button class="btn ghost sm" id="fclear">${icon("x", "sm")}条件をクリア</button>` : ""}
  </div>`;
}
function bindToolbar(root, st, rerender) {
  const on = (id, k) => { const el = $("#" + id, root); if (!el) return; el.onchange = () => { st[k] = el.value; st.sel = []; rerender(); }; };
  on("fdept", "dept"); on("fuser", "user"); on("ffrom", "from"); on("fto", "to"); on("ftype", "type");
  const q = $("#fq", root); if (q) { let t; q.oninput = () => { clearTimeout(t); t = setTimeout(() => { st.q = q.value; rerender(); }, 250); }; }
  const c = $("#fclear", root); if (c) c.onclick = () => { Object.assign(st, { q: "", dept: "", user: "", from: "", to: "", type: "" }); rerender(); };
  $$("[data-tab]", root).forEach(b => b.onclick = () => { st.tab = b.dataset.tab; st.sel = []; rerender(); });
}
import { refresh as rerender } from "./kit.js";

/* 明細単位の CSV（会計ソフトへの取り込みを想定した列構成） */
export function exportLinesCsv(claims, filename) { csvDownload(filename, linesCsvRows(claims)); }
export function linesCsvRows(claims) {
  const head = ["申請番号", "申請種別", "状態", "申請者", "従業員番号", "事業部", "事業部コード", "利用日", "経費カテゴリ", "勘定科目", "支払先・区間", "利用目的", "支払方法", "金額（税込）", "税率", "10%対象", "消費税10%", "8%対象", "消費税8%", "インボイス登録番号", "領収書", "申請日", "承認日", "支払予定日", "精算方法", "精算日", "明細ID", "申請ID"];
  const rows = [head];
  const acct = new Map(S.settings.categories.map(c => [c.name, c.account]));
  const dt = t => { const ms = t?.toMillis ? t.toMillis() : 0; return ms ? D.ymd(new Date(ms)) : ""; };
  for (const { claim: c, line: l } of D.flattenLines(claims)) {
    const u = S.users.get(c.owner) || {};
    const t = c.kind === "transport" ? { g10: l.amount | 0, g8: 0, gx: 0 } : D.taxSplit(l);
    const cat = D.lineCategory(c, l);
    rows.push([c.no, kindLabel(c), D.STATUS[c.status]?.label, userName(c.owner), u.employeeNo || "", deptName(c.departmentId), S.deptMap.get(c.departmentId)?.code || "",
      c.kind === "transport" && l.dates?.length > 1 ? l.dates.join(" ") : l.date, cat, c.kind === "transport" ? "旅費交通費" : (acct.get(l.category) || l.category),
      c.kind === "transport" ? `${l.from}→${l.to}（${D.TRANSIT_MODES[l.mode] || ""}・${D.TRIP[l.trip] || ""}）` : l.payee, l.purpose, D.PAY_METHODS[l.payMethod] || "",
      l.amount, c.kind === "transport" ? "10%" : D.TAX[l.taxRate || "10"], t.g10, D.taxOf(t.g10, 10), t.g8, D.taxOf(t.g8, 8), l.invoiceNo || "", l.receiptId ? "あり" : "なし",
      dt(c.submittedAt), dt(c.approvedAt), c.scheduledPayDate || "", D.PAYOUT_METHODS[c.payMethod] || "", dt(c.paidAt), l.id || "", c.id]);
  }
  return rows;
}

/* ========== 経費申請管理・交通費管理（管理者） ========== */
const adminState = { expense: makeFilterState(), transport: makeFilterState() };
export const claimsAdmin = {
  title: p => p.kind === "transport" ? "交通費管理" : "経費申請管理",
  render(p) {
    const kind = p.kind === "transport" ? "transport" : "expense";
    const st = adminState[kind]; applyParams(st, p);
    const base = allClaims().filter(c => c.kind === kind && c.status !== "draft");
    const scoped = filterList(base, st, { useTab: false });
    const list = filterList(base, st);
    const selectable = c => c.status === "submitted" && D.canTransition("approve", c, actor(), S.settings);
    const selected = st.sel.filter(id => list.some(c => c.id === id && selectable(c)));
    const selClaims = list.filter(c => selected.includes(c.id));
    const commute = kind === "transport" ? scoped.filter(c => c.transportType === "commute") : [];
    return `<div class="page-head"><div><h2>${kind === "transport" ? "交通費管理" : "経費申請管理"}</h2><p>${kind === "transport" ? "通勤交通費と業務交通費を区別して管理します。" : "全従業員の経費申請を、状態・事業部・期間で絞り込めます。"}</p></div>
      <div class="actions"><button class="btn" id="csv">${icon("download", "sm")}CSV出力（${list.length}件）</button></div></div>
      ${kind === "transport" ? `<div class="kpis" style="grid-template-columns:repeat(3,minmax(0,1fr))">
        <div class="kpi"><span class="k">${icon("train", "sm")}業務交通費</span><span class="v amt">${D.yen(sumTotal(scoped.filter(c => c.transportType !== "commute" && D.COUNTED.includes(c.status))))}</span><span class="s">表示条件内・承認待ち以降</span></div>
        <div class="kpi"><span class="k">${icon("home", "sm")}通勤交通費</span><span class="v amt">${D.yen(sumTotal(commute.filter(c => D.COUNTED.includes(c.status))))}</span><span class="s">表示条件内・承認待ち以降</span></div>
        <div class="kpi"><span class="k">${icon("calendar", "sm")}明細の利用日数</span><span class="v amt">${D.sumInt(D.flattenLines(scoped.filter(c => D.COUNTED.includes(c.status))), x => x.line.dates?.length || 1)}<small>日</small></span><span class="s">複数日まとめ申請を含む</span></div></div>` : ""}
      <section class="card">${tabsHtml(TABS_ADMIN, scoped, st)}${toolbar(st, { transport: kind === "transport" })}
        ${claimTable(list, { sort: st.sort, from: kind === "transport" ? "transport" : "claims", select: st.tab === "submitted" ? { selected, can: selectable } : null, loading: !S.loaded.claims, empty: base.length ? "条件に合う申請はありません" : "まだ申請はありません" })}
        ${list.length ? `<div class="card-foot" style="justify-content:space-between"><span class="muted small">${list.length}件</span><span>合計 <b class="amt">${D.yen(sumTotal(list))}</b></span></div>` : ""}
        ${selected.length ? bulkBar(selClaims) : ""}</section>`;
  },
  mount(root, p) {
    const kind = p.kind === "transport" ? "transport" : "expense";
    const st = adminState[kind];
    const base = () => filterList(allClaims().filter(c => c.kind === kind && c.status !== "draft"), st);
    bindToolbar(root, st, rerender);
    bindTable(root, { sort: st.sort, onSort: s => { st.sort = s; rerender(); }, select: { selected: st.sel, visible: base().filter(c => c.status === "submitted" && D.canTransition("approve", c, actor(), S.settings)).map(c => c.id) }, onSelect: s => { st.sel = s; rerender(); } });
    $("#csv", root).onclick = () => exportLinesCsv(base(), `${kind === "transport" ? "交通費" : "経費"}明細_${D.ymd(new Date())}.csv`);
    bindBulk(root, () => base().filter(c => st.sel.includes(c.id)), () => { st.sel = []; rerender(); });
  },
};
function bulkBar(sel) {
  return `<div class="bulkbar"><span>${sel.length}件を選択・<b class="amt">${D.yen(sumTotal(sel))}</b></span><span class="spacer"></span>
    <button class="btn sm" data-bulk="return">${icon("undo", "sm")}一括差し戻し</button><button class="btn primary sm" data-bulk="approve">${icon("check", "sm")}一括承認</button></div>`;
}
function bindBulk(root, getSel, done) {
  $$("[data-bulk]", root).forEach(b => b.onclick = async () => {
    const sel = getSel(); if (!sel.length) return;
    const action = b.dataset.bulk;
    const res = await dialog({
      title: action === "approve" ? `${sel.length}件を承認しますか？` : `${sel.length}件を差し戻しますか？`,
      body: `合計 ${D.yen(sumTotal(sel))}。${action === "approve" ? "承認しても精算済みにはなりません。支払予定日は「支払・精算管理」で設定します。" : "申請者に理由が通知され、修正して再申請できます。"}`,
      fields: `<div class="field"><label for="bc">${action === "approve" ? "コメント（任意）" : "差し戻しの理由"}${action === "return" ? `<span class="req">必須</span>` : ""}</label><textarea id="bc" name="comment" maxlength="1000" rows="3"></textarea><span class="err" id="bc-err"></span></div>`,
      ok: action === "approve" ? "承認する" : "差し戻す", danger: action === "return",
      validate: (d) => { if (action === "return" && !d.comment) { $("#bc-err").textContent = "理由を入力してください"; return true; } },
    });
    if (!res) return;
    b.disabled = true;
    const r = await bulkTransition(sel, action, { comment: res.comment });
    if (r.failed.length) toast(`${r.ok}件を処理しました。${r.failed.length}件は処理できませんでした：${errMsg(r.failed[0].error)}`, "error");
    else toast(`${r.ok}件を${action === "approve" ? "承認" : "差し戻し"}しました`);
    done();
  });
}

/* ========== 承認待ち ========== */
const apprState = { sort: { key: "submitted", dir: "asc" }, sel: [], q: "" };
export const approvals = {
  title: () => "承認待ち",
  render() {
    const list = pendingForMe().filter(c => matchText(c, apprState.q));
    const sel = apprState.sel.filter(id => list.some(c => c.id === id));
    const selClaims = list.filter(c => sel.includes(c.id));
    const long = list.filter(isLongPending);
    const own = [...S.claims.values()].filter(c => c.status === "submitted" && c.owner === S.uid);
    return `<div class="page-head"><div><h2>承認待ち</h2><p>${isAdmin() ? "全従業員" : "あなたが承認担当"}の申請です。内容と領収書を確認して、承認・差し戻し・却下を行います。</p></div></div>
      <div class="kpis" style="grid-template-columns:repeat(3,minmax(0,1fr))">
        <div class="kpi"><span class="k">${icon("approve", "sm")}承認待ち</span><span class="v amt">${list.length}<small>件</small></span><span class="s amt">${D.yen(sumTotal(list))}</span></div>
        <div class="kpi"><span class="k">${icon("hourglass", "sm")}${S.settings.longPendingDays}日以上経過</span><span class="v amt">${long.length}<small>件</small></span><span class="s">早めの対応をお願いします</span></div>
        <div class="kpi"><span class="k">${icon("clock", "sm")}最も古い申請</span><span class="v amt">${list.length ? Math.max(...list.map(c => ageDays(c.submittedAt))) : 0}<small>日前</small></span><span class="s">申請日からの経過日数</span></div></div>
      ${own.length && !S.settings.allowSelfApprove ? `<div class="alert info">${icon("info")}<div class="grow">あなた自身の申請（${own.length}件）は、ほかの承認者が承認します。</div></div>` : ""}
      <section class="card"><div class="toolbar"><label class="search grow">${icon("search", "sm")}<input type="search" id="aq" placeholder="申請者・支払先・目的で検索" value="${esc(apprState.q)}" style="width:100%" aria-label="検索"></label></div>
        ${claimTable(list, { sort: apprState.sort, from: "approvals", select: { selected: sel, can: c => D.canTransition("approve", c, actor(), S.settings) }, loading: !S.loaded.claims, empty: "承認待ちの申請はありません", emptyBody: "新しい申請が届くと通知でお知らせします。" })}
        ${sel.length ? bulkBar(selClaims) : ""}</section>`;
  },
  mount(root) {
    const vis = () => pendingForMe().filter(c => matchText(c, apprState.q));
    bindTable(root, { sort: apprState.sort, onSort: s => { apprState.sort = s; rerender(); }, select: { selected: apprState.sel, visible: vis().filter(c => D.canTransition("approve", c, actor(), S.settings)).map(c => c.id) }, onSelect: s => { apprState.sel = s; rerender(); } });
    const q = $("#aq", root); let t; q.oninput = () => { clearTimeout(t); t = setTimeout(() => { apprState.q = q.value; rerender(); }, 250); };
    bindBulk(root, () => vis().filter(c => apprState.sel.includes(c.id)), () => { apprState.sel = []; rerender(); });
  },
};

/* ========== 申請履歴（本人） ========== */
const histState = makeFilterState();
export const history = {
  title: () => "申請履歴",
  render(p) {
    applyParams(histState, p);
    const mine = myClaims();
    const scoped = filterList(mine, histState, { useTab: false });
    const list = filterList(mine, histState);
    const st = { ...histState };
    return `<div class="page-head"><div><h2>申請履歴</h2><p>下書き・差し戻しの申請は、開いて編集・再申請できます。</p></div>
      <div class="actions"><a class="btn" href="#/new/transport">${icon("train", "sm")}交通費申請</a><a class="btn primary" href="#/new">${icon("plus", "sm")}経費申請</a></div></div>
      <section class="card">${tabsHtml(TABS_MINE, scoped, st)}${toolbar(histState, { users: false })}
        ${claimTable(list, { sort: histState.sort, showOwner: false, from: "history", loading: !S.loaded.claims, empty: mine.length ? "条件に合う申請はありません" : "まだ申請はありません", emptyBody: mine.length ? "" : "「経費申請」から最初の申請を作成しましょう。領収書はスマートフォンのカメラで撮影できます。" })}
        ${list.length ? `<div class="card-foot" style="justify-content:space-between"><span class="muted small">${list.length}件</span><span>合計 <b class="amt">${D.yen(sumTotal(list))}</b></span></div>` : ""}</section>`;
  },
  mount(root) {
    bindToolbar(root, histState, rerender);
    bindTable(root, { sort: histState.sort, onSort: s => { histState.sort = s; rerender(); }, select: { selected: [] }, onSelect: () => { } });
  },
};
export { claimTitle, periodLabel, submittedDate };

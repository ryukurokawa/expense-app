/* 経費分析：期間・軸・状態で集計し、CSV で出力する（明細単位で集計） */
import { S, userName, deptName, today } from "../store.js";
import * as D from "../domain.js";
import { esc, icon, fmtMonth, toMs, barChart, hbars, stateBox, loadingBox, options, csvDownload, th, sortRows, $, $$, refresh } from "./kit.js";
import { allClaims, matchText } from "./common.js";
import { exportLinesCsv } from "./claims.js";

const DIMS = { month: "年月別", employee: "従業員別", dept: "事業部別", category: "経費カテゴリ別", method: "支払方法別", status: "精算状況別" };
const SCOPES = { counted: "承認待ち以降（差し戻し・却下・取り下げを除く）", settled: "承認済み以降（承認済み・支払予定・精算済み）", paid: "精算済みのみ", all: "下書き以外すべて" };
const st = { from: "", to: "", dim: "category", scope: "counted", dept: "", kind: "", q: "", sort: { key: "amount", dir: "desc" }, key: "" };
const keyOf = {
  month: x => D.ymOf(x.line.date), employee: x => x.claim.owner, dept: x => x.claim.departmentId || "", category: x => D.lineCategory(x.claim, x.line),
  method: x => x.claim.kind === "transport" ? "transport" : (x.line.payMethod || "other"), status: x => x.claim.status,
};
const labelOf = {
  month: k => fmtMonth(k), employee: k => userName(k), dept: k => deptName(k), category: k => k,
  method: k => k === "transport" ? "交通費（区間精算）" : D.PAY_METHODS[k] || k, status: k => D.STATUS[k]?.label || k,
};
function scoped() {
  const inScope = { counted: c => D.COUNTED.includes(c.status), settled: c => D.UNPAID.includes(c.status) || c.status === "paid", paid: c => c.status === "paid", all: c => c.status !== "draft" }[st.scope];
  const claims = allClaims().filter(c => inScope(c) && (!st.dept || (c.departmentId || "") === st.dept) && (!st.kind || c.kind === st.kind) && matchText(c, st.q));
  const lines = D.flattenLines(claims).filter(x => { const m = D.ymOf(x.line.date); return (!st.from || m >= st.from) && (!st.to || m <= st.to); });
  return { claims: [...new Set(lines.map(x => x.claim))], lines };
}

export const analytics = {
  title: () => "経費分析",
  render(p) {
    const k = JSON.stringify(p);
    if (st.key !== k) {
      st.key = k; const ym = D.ymOf(today());
      st.from = p.from || D.addMonths(ym, -5); st.to = p.to || ym;
      if (p.dim && DIMS[p.dim]) st.dim = p.dim;
      if (p.dept !== undefined) st.dept = p.dept;
    }
    if (!S.loaded.claims) return `<section class="card">${loadingBox(6)}</section>`;
    const { claims, lines } = scoped();
    const groups = D.groupSum(lines, keyOf[st.dim], x => x.line.amount | 0).map(g => ({ ...g, label: labelOf[st.dim](g.key), claims: new Set(lines.filter(x => keyOf[st.dim](x) === g.key).map(x => x.claim.id)).size }));
    const total = D.sumInt(lines, x => x.line.amount);
    let chart;
    if (st.dim === "month") {
      const months = []; for (let m = st.from; m <= st.to && months.length < 36; m = D.addMonths(m, 1)) months.push(m);
      const map = new Map(groups.map(g => [g.key, g.amount]));
      chart = barChart(months.map(m => ({ label: `${m.slice(2, 4)}/${Number(m.slice(5))}`, value: map.get(m) || 0, current: m === D.ymOf(today()) })));
    } else chart = hbars(groups.slice(0, 12).map(g => ({ label: g.label, value: g.amount, sub: `${g.count}明細` })));
    const rows = sortRows(groups, st.sort.key, st.sort.dir, { label: g => g.label, amount: g => g.amount, count: g => g.count, claims: g => g.claims, key: g => g.key });
    const months = D.monthRange(D.ymOf(today()), 36).reverse();
    return `<div class="page-head"><div><h2>経費分析</h2><p>明細の利用月で集計します。差し戻し・却下などを含めるかは「対象」で切り替えます。</p></div>
      <div class="actions"><button class="btn" id="sumCsv">${icon("download", "sm")}集計CSV</button><button class="btn" id="lineCsv">${icon("download", "sm")}明細CSV</button><button class="btn" id="jrnCsv" title="承認済み以降の申請を仕訳形式で出力">${icon("download", "sm")}仕訳CSV</button></div></div>
      <section class="card"><div class="toolbar">
        <label class="small muted" for="af">期間</label><select id="af">${options(months.map(m => [m, fmtMonth(m)]), st.from)}</select><span class="muted">〜</span><select id="at">${options(months.map(m => [m, fmtMonth(m)]), st.to)}</select>
        <select id="adim" aria-label="集計の軸">${options(DIMS, st.dim)}</select>
        <select id="ascope" aria-label="対象">${options(SCOPES, st.scope)}</select>
        <select id="adept" aria-label="事業部">${options(S.departments.map(d => [d.id, d.name]), st.dept, { empty: "すべての事業部" })}</select>
        <select id="akind" aria-label="種類">${options({ expense: "経費のみ", transport: "交通費のみ" }, st.kind, { empty: "経費・交通費" })}</select>
        <label class="search grow">${icon("search", "sm")}<input type="search" id="aq" value="${esc(st.q)}" placeholder="支払先・目的・申請者で絞り込み" style="width:100%" aria-label="検索"></label></div>
        <div class="card-body"><div class="kpis" style="margin-bottom:16px">
          <div class="kpi"><span class="k">合計金額</span><span class="v amt">${D.yen(total)}</span><span class="s">${fmtMonth(st.from)}〜${fmtMonth(st.to)}</span></div>
          <div class="kpi"><span class="k">申請数</span><span class="v amt">${claims.length}<small>件</small></span><span class="s">${lines.length}明細</span></div>
          <div class="kpi"><span class="k">1申請あたり</span><span class="v amt">${D.yen(claims.length ? Math.round(total / claims.length) : 0)}</span><span class="s">平均</span></div>
          <div class="kpi"><span class="k">申請者数</span><span class="v amt">${new Set(claims.map(c => c.owner)).size}<small>人</small></span><span class="s">${new Set(claims.map(c => c.departmentId)).size}事業部</span></div></div>
          ${lines.length ? chart : stateBox({ icon: "chart", title: "条件に合うデータがありません", body: "期間や対象を変更してください。" })}</div></section>
      ${lines.length ? `<section class="card"><div class="card-head"><h3>${DIMS[st.dim]}の集計</h3><span class="sub">${groups.length}区分</span></div>
        <div class="table-wrap"><table class="tbl"><thead><tr>${th(DIMS[st.dim].replace("別", ""), "label", st.sort)}${th("明細数", "count", st.sort, "r")}${th("申請数", "claims", st.sort, "r")}${th("金額", "amount", st.sort, "r")}<th class="r">構成比</th></tr></thead><tbody>
          ${rows.map(g => `<tr><td>${esc(g.label)}</td><td class="r amt">${g.count}</td><td class="r amt">${g.claims}</td><td class="r amt">${D.yen(g.amount)}</td><td class="r amt">${(g.amount / (total || 1) * 100).toFixed(1)}%</td></tr>`).join("")}
        </tbody><tfoot><tr><td>合計</td><td class="r amt">${lines.length}</td><td class="r amt">${claims.length}</td><td class="r amt">${D.yen(total)}</td><td class="r">100%</td></tr></tfoot></table></div></section>` : ""}`;
  },
  mount(root) {
    const on = (id, key) => { const el = $("#" + id, root); el.onchange = () => { st[key] = el.value; if (st.from > st.to) [st.from, st.to] = [st.to, st.from]; refresh(); }; };
    on("af", "from"); on("at", "to"); on("adim", "dim"); on("ascope", "scope"); on("adept", "dept"); on("akind", "kind");
    const q = $("#aq", root); let t; q.oninput = () => { clearTimeout(t); t = setTimeout(() => { st.q = q.value; refresh(); }, 250); };
    $$("[data-sort]", root).forEach(b => b.onclick = () => { const k = b.dataset.sort; st.sort = st.sort.key === k ? { key: k, dir: st.sort.dir === "asc" ? "desc" : "asc" } : { key: k, dir: k === "label" ? "asc" : "desc" }; refresh(); });
    const span = `${st.from}_${st.to}`;
    $("#sumCsv", root).onclick = () => {
      const { lines } = scoped();
      const g = D.groupSum(lines, keyOf[st.dim], x => x.line.amount | 0);
      const total = D.sumInt(lines, x => x.line.amount);
      csvDownload(`経費集計_${DIMS[st.dim]}_${span}.csv`, [[DIMS[st.dim].replace("別", ""), "コード", "明細数", "金額", "構成比(%)"], ...g.map(x => [labelOf[st.dim](x.key), st.dim === "dept" ? (S.deptMap.get(x.key)?.code || "") : x.key, x.count, x.amount, (x.amount / (total || 1) * 100).toFixed(1)]), ["合計", "", lines.length, total, "100.0"]]);
    };
    $("#lineCsv", root).onclick = () => { const { lines } = scoped(); exportLinesCsv(onlyLines(lines), `経費明細_${span}.csv`); };
    $("#jrnCsv", root).onclick = () => journalCsv(scoped().lines.filter(x => D.UNPAID.includes(x.claim.status) || x.claim.status === "paid"), `経費仕訳_${span}.csv`);
  },
};
/* 期間で絞った明細だけを含む申請の写しを作る */
function onlyLines(lines) {
  const m = new Map();
  for (const { claim, line } of lines) { const c = m.get(claim.id) || { ...claim, lines: [] }; c.lines.push(line); m.set(claim.id, c); }
  return [...m.values()];
}
/* 仕訳形式：1明細＝1伝票、税率が混在する明細は借方を分ける。部門に事業部を入れる */
function journalCsv(lines, filename) {
  const credit = S.settings.creditAccount || "未払金";
  const acct = new Map(S.settings.categories.map(c => [c.name, c.account]));
  const kubun = { g10: "課税仕入10%", g8: "課税仕入8%（軽減）", gx: "対象外" };
  const rows = [["伝票番号", "取引日", "借方勘定科目", "借方部門", "借方税区分", "借方金額", "借方税額", "貸方勘定科目", "貸方補助科目", "貸方金額", "摘要", "取引先", "インボイス登録番号", "申請番号", "明細ID"]];
  lines.sort((a, b) => (a.line.date || "").localeCompare(b.line.date || "")).forEach(({ claim: c, line: l }, i) => {
    const t = c.kind === "transport" ? { g10: l.amount | 0, g8: 0, gx: 0 } : D.taxSplit(l);
    const account = c.kind === "transport" ? "旅費交通費" : (acct.get(l.category) || l.category);
    const memo = c.kind === "transport" ? `${D.TRANSPORT_TYPES[c.transportType] || "交通費"} ${l.from}→${l.to} ${D.TRIP[l.trip] || ""}×${l.dates?.length || 1}日 ${l.purpose}` : `${l.purpose}`;
    [["g10", 10], ["g8", 8], ["gx", 0]].filter(([k]) => t[k] > 0).forEach(([k, rate]) => rows.push([i + 1, (l.date || "").replace(/-/g, "/"), account, deptName(c.departmentId), kubun[k], t[k], rate ? D.taxOf(t[k], rate) : 0, credit, userName(c.owner), t[k], memo, c.kind === "transport" ? D.TRANSIT_MODES[l.mode] : l.payee, l.invoiceNo || "", c.no, l.id || ""]));
  });
  csvDownload(filename, rows);
}
export { toMs };

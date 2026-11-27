/* 支払・精算管理：承認済み → 支払予定日の設定 → 精算完了 */
import { S, userName, deptName, bulkTransition, errMsg, today } from "../store.js";
import * as D from "../domain.js";
import { esc, icon, money, fmtDate, fmtDateLong, fmtTs, fmtMonth, toMs, stateBox, loadingBox, toast, dialog, options, csvDownload, $, $$, refresh } from "./kit.js";
import { allClaims, claimTable, bindTable, sumTotal, expectedPayDate, submittedDate } from "./common.js";
import { scheduleDialog } from "./detail.js";

const st = { tab: "approved", sel: [], sort: { key: "date", dir: "asc" }, month: "", key: "" };
const paidYm = c => { const ms = toMs(c.paidAt); return ms ? D.ymOf(D.ymd(new Date(ms))) : ""; };
const methodOf = c => c.payMethod || S.users.get(c.owner)?.payoutMethod || "bank";
function ruleText(s) {
  const close = s.closingDay >= 31 ? "月末" : `${s.closingDay}日`;
  const pm = ["当月", "翌月", "翌々月"][s.payMonthOffset] || "翌月";
  const pd = s.payDay >= 31 ? "月末" : `${s.payDay}日`;
  return `${close}締め・${pm}${pd}払い（休日の場合は${s.holidayRule === "after" ? "翌" : "前"}営業日）`;
}

export const payments = {
  title: () => "支払・精算管理",
  render(p) {
    const key = JSON.stringify(p);
    if (st.key !== key) { st.key = key; if (p.tab) st.tab = p.tab; st.sel = []; }
    if (!st.month) st.month = D.ymOf(today());
    if (!S.loaded.claims) return `<section class="card">${loadingBox(6)}</section>`;
    const t = today();
    const claims = allClaims();
    const approved = claims.filter(c => c.status === "approved");
    const scheduled = claims.filter(c => c.status === "scheduled");
    const paid = claims.filter(c => c.status === "paid");
    const cyc = D.nextCycle(t, S.settings);
    const nextDate = scheduled.map(c => c.scheduledPayDate).filter(d => d >= t).sort()[0];
    const overdue = scheduled.filter(c => c.scheduledPayDate < t);
    const tabs = [["approved", "支払予定日の設定待ち", approved.length], ["scheduled", "支払予定", scheduled.length], ["paid", "精算履歴", null]];
    let body = "";
    if (st.tab === "approved") {
      const sel = st.sel.filter(id => approved.some(c => c.id === id));
      const selC = approved.filter(c => sel.includes(c.id));
      body = `<div class="toolbar"><span class="muted small">承認済みで、まだ支払予定日が決まっていない申請です。選択して一括で予定日と精算方法を設定します。</span></div>
        ${claimTable(approved, { sort: st.sort, from: "payments", select: { selected: sel, can: () => true }, empty: "設定待ちの申請はありません", emptyBody: "承認された申請がここに表示されます。" })}
        ${sel.length ? `<div class="bulkbar"><span>${sel.length}件・<b class="amt">${D.yen(sumTotal(selC))}</b>・${new Set(selC.map(c => c.owner)).size}人</span><span class="spacer"></span><button class="btn primary sm" data-bulk-schedule>${icon("calendar", "sm")}支払予定日を設定</button></div>`
          : approved.length ? `<div class="card-foot" style="justify-content:space-between"><span class="muted small">規定の支払日：${fmtDate(D.standardPayDate(t, S.settings), { wd: true })}（今日申請した場合）</span><span>合計 <b class="amt">${D.yen(sumTotal(approved))}</b></span></div>` : ""}`;
    } else if (st.tab === "scheduled") {
      const byDate = new Map();
      scheduled.forEach(c => { const a = byDate.get(c.scheduledPayDate) || []; a.push(c); byDate.set(c.scheduledPayDate, a); });
      const dates = [...byDate.keys()].sort();
      body = dates.length ? dates.map(d => {
        const list = byDate.get(d);
        const people = D.groupSum(list, c => c.owner + "|" + methodOf(c));
        const bank = sumTotal(list.filter(c => methodOf(c) === "bank")), cash = sumTotal(list.filter(c => methodOf(c) === "cash"));
        const late = d < t;
        return `<div style="border-bottom:1px solid var(--border)"><div class="card-head" style="border-bottom:none;background:${late ? "var(--danger-bg)" : "var(--surface-2)"}">
            <h3>${icon("calendar")}${fmtDateLong(d)}${late ? `<span class="tag danger">予定日超過</span>` : d === t ? `<span class="tag warn">本日</span>` : ""}${list.some(c => c.adhoc) ? `<span class="tag">臨時精算を含む</span>` : ""}</h3>
            <div class="inline"><span class="small muted">振込 ${D.yen(bank)}・現金 ${D.yen(cash)}</span><b class="amt">${D.yen(sumTotal(list))}</b>
              <button class="btn sm" data-csv-date="${d}">${icon("download", "sm")}支払一覧CSV</button>
              <button class="btn primary sm" data-pay-date="${d}">${icon("checkCircle", "sm")}この日の分を精算完了</button></div></div>
          <div class="table-wrap"><table class="tbl"><thead><tr><th>従業員</th><th>所属</th><th>精算方法</th><th class="r">件数</th><th class="r">支払額</th><th></th></tr></thead><tbody>
            ${people.map(g => { const [uid, m] = g.key.split("|"); const ids = list.filter(c => c.owner === uid && methodOf(c) === m); return `<tr><td>${esc(userName(uid))}</td><td class="small">${esc(deptName(S.users.get(uid)?.departmentId))}</td><td>${esc(D.PAYOUT_METHODS[m])}</td><td class="r amt">${g.count}</td><td class="r">${money(g.amount)}</td>
              <td class="r"><span class="inline" style="justify-content:flex-end">${ids.map(c => `<a class="small num" href="#/claim/${esc(c.id)}?from=payments">${esc(c.no)}</a>`).join(" ")}<button class="btn sm" data-pay-ids="${ids.map(c => c.id).join(",")}">精算完了</button></span></td></tr>`; }).join("")}
          </tbody></table></div></div>`;
      }).join("") : stateBox({ icon: "calendarClock", title: "支払予定はありません", body: "「支払予定日の設定待ち」から予定日を設定すると、日付ごとにまとめて表示します。" });
    } else {
      const months = [...new Set(paid.map(paidYm).filter(Boolean))].sort().reverse();
      if (!months.includes(st.month)) months.unshift(st.month);
      const list = paid.filter(c => paidYm(c) === st.month);
      const people = D.groupSum(list, c => c.owner);
      body = `<div class="toolbar"><label class="small muted" for="pm">精算月</label><select id="pm">${options(months.map(m => [m, fmtMonth(m)]), st.month)}</select>
          <span class="grow"></span><button class="btn sm" id="paidCsv" ${list.length ? "" : "disabled"}>${icon("download", "sm")}CSV出力</button></div>
        ${list.length ? `<div class="card-body"><div class="grid g-2">${people.slice(0, 8).map(g => `<div class="kv"><span>${esc(userName(g.key))}（${g.count}件）</span><b class="amt">${D.yen(g.amount)}</b></div>`).join("")}</div></div>` : ""}
        ${claimTable(list, { sort: { key: "submitted", dir: "desc" }, from: "payments", columns: { pay: true }, empty: `${fmtMonth(st.month)}の精算はありません` })}
        ${list.length ? `<div class="card-foot" style="justify-content:space-between"><span class="muted small">${list.length}件</span><span>合計 <b class="amt">${D.yen(sumTotal(list))}</b></span></div>` : ""}`;
    }
    return `<div class="page-head"><div><h2>支払・精算管理</h2><p>${esc(ruleText(S.settings))}。<a href="#/settings">締め日・支払日を変更</a></p></div></div>
      ${overdue.length ? `<div class="alert danger">${icon("alert")}<div class="grow">支払予定日を過ぎた未精算が ${overdue.length}件（${D.yen(sumTotal(overdue))}）あります。支払済みなら精算完了に、未払いなら予定日を変更してください。</div></div>` : ""}
      <div class="kpis">
        <div class="kpi"><span class="k">${icon("wallet", "sm")}予定日の設定待ち</span><span class="v amt">${D.yen(sumTotal(approved))}</span><span class="s">${approved.length}件</span></div>
        <div class="kpi"><span class="k">${icon("calendar", "sm")}次回の支払</span><span class="v amt">${nextDate ? D.yen(sumTotal(scheduled.filter(c => c.scheduledPayDate === nextDate))) : "—"}</span><span class="s">${nextDate ? fmtDate(nextDate, { wd: true }) : "確定した予定なし"}</span></div>
        <div class="kpi"><span class="k">${icon("banknote", "sm")}支払予定の合計</span><span class="v amt">${D.yen(sumTotal(scheduled))}</span><span class="s">振込 ${D.yen(sumTotal(scheduled.filter(c => methodOf(c) === "bank")))}・現金 ${D.yen(sumTotal(scheduled.filter(c => methodOf(c) === "cash")))}</span></div>
        <div class="kpi"><span class="k">${icon("calendarClock", "sm")}次の締め日</span><span class="v">${fmtDate(cyc.closing, { wd: true })}</span><span class="s">定期精算日 ${fmtDate(cyc.payDate, { wd: true })}</span></div>
      </div>
      <section class="card"><div class="tabs" role="tablist">${tabs.map(([k, l, n]) => `<button role="tab" data-ptab="${k}" aria-selected="${st.tab === k}">${l}${n !== null ? `<span class="badge plain t-neutral" style="height:18px;padding:0 6px">${n}</span>` : ""}</button>`).join("")}</div>${body}</section>`;
  },
  mount(root) {
    $$("[data-ptab]", root).forEach(b => b.onclick = () => { st.tab = b.dataset.ptab; st.sel = []; refresh(); });
    const approved = () => allClaims().filter(c => c.status === "approved");
    bindTable(root, { sort: st.sort, onSort: s => { st.sort = s; refresh(); }, select: { selected: st.sel, visible: approved().map(c => c.id) }, onSelect: s => { st.sel = s; refresh(); } });
    const bs = $("[data-bulk-schedule]", root);
    if (bs) bs.onclick = async () => {
      const sel = approved().filter(c => st.sel.includes(c.id)); if (!sel.length) return;
      const r = await scheduleDialog(sel); if (!r) return;
      bs.disabled = true;
      const res = await bulkTransition(sel, "schedule", c => ({ ...r, payMethod: r.payMethod === "auto" ? methodOf(c) : r.payMethod }));
      report(res, "支払予定日を設定しました"); st.sel = []; refresh();
    };
    const payList = async (list, label) => {
      if (!list.length) return;
      const r = await dialog({
        title: `${list.length}件を精算完了にしますか？`,
        body: `${label}。合計 <b class="amt">${D.yen(sumTotal(list))}</b>（${new Set(list.map(c => c.owner)).size}人）。実際に支払いが済んでから記録してください。同じ申請を二重に精算完了にすることはできません。`,
        fields: `<div class="field"><label for="ref">支払記録（任意）</label><input type="text" id="ref" name="payRef" maxlength="100" placeholder="例：${fmtDate(today())} 総合振込で送金"></div>`,
        ok: "精算完了にする",
      });
      if (!r) return;
      const res = await bulkTransition(list, "pay", { payRef: r.payRef });
      report(res, "精算完了にしました"); refresh();
    };
    $$("[data-pay-date]", root).forEach(b => b.onclick = () => payList(allClaims().filter(c => c.status === "scheduled" && c.scheduledPayDate === b.dataset.payDate), fmtDateLong(b.dataset.payDate) + "支払分"));
    $$("[data-pay-ids]", root).forEach(b => b.onclick = () => { const ids = b.dataset.payIds.split(","); const list = allClaims().filter(c => ids.includes(c.id) && c.status === "scheduled"); payList(list, userName(list[0]?.owner) + "さんの分"); });
    $$("[data-csv-date]", root).forEach(b => b.onclick = () => {
      const d = b.dataset.csvDate;
      const list = allClaims().filter(c => c.status === "scheduled" && c.scheduledPayDate === d);
      const rows = [["支払予定日", "従業員", "従業員番号", "所属事業部", "精算方法", "件数", "支払額", "申請番号"]];
      D.groupSum(list, c => c.owner + "|" + methodOf(c)).forEach(g => { const [uid, m] = g.key.split("|"); const u = S.users.get(uid) || {}; rows.push([d, userName(uid), u.employeeNo || "", deptName(u.departmentId), D.PAYOUT_METHODS[m], g.count, g.amount, list.filter(c => c.owner === uid && methodOf(c) === m).map(c => c.no).join(" ")]); });
      csvDownload(`支払一覧_${d}.csv`, rows);
    });
    const pm = $("#pm", root); if (pm) pm.onchange = () => { st.month = pm.value; refresh(); };
    const pc = $("#paidCsv", root); if (pc) pc.onclick = () => {
      const list = allClaims().filter(c => c.status === "paid" && paidYm(c) === st.month);
      const rows = [["精算日時", "申請番号", "従業員", "所属事業部", "精算方法", "支払額", "支払予定日", "臨時精算", "支払記録"]];
      list.forEach(c => rows.push([fmtTs(c.paidAt), c.no, userName(c.owner), deptName(c.departmentId), D.PAYOUT_METHODS[c.payMethod] || "", c.total, c.scheduledPayDate || "", c.adhoc ? "はい" : "", c.payRef || ""]));
      csvDownload(`精算履歴_${st.month}.csv`, rows);
    };
  },
};
function report(res, msg) {
  if (res.failed.length) toast(`${res.ok}件を処理しました。${res.failed.length}件は処理できませんでした（ほかの人が先に処理した可能性があります）：${errMsg(res.failed[0].error)}`, "error");
  else toast(`${msg}（${res.ok}件）`);
}
export { expectedPayDate, submittedDate };

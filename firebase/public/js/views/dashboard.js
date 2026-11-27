/* 管理者ダッシュボード：会社全体の経費状況 */
import { S, userName, deptName, today } from "../store.js";
import * as D from "../domain.js";
import { esc, icon, money, fmtDate, fmtMonth, fmtAgo, toMs, statusBadge, barChart, hbars, delta, stateBox, loadingBox } from "../ui.js";
import { allClaims, isLongPending, claimTitle, submittedDate, sumTotal, ageDays } from "./common.js";

export const title = () => "ダッシュボード";
const subMonth = c => (submittedDate(c) || "").slice(0, 7);
const paidMonth = c => { const ms = toMs(c.paidAt); return ms ? D.ymOf(D.ymd(new Date(ms))) : ""; };

export function render() {
  if (!S.loaded.claims) return `<div class="kpis">${[1, 2, 3, 4].map(() => `<div class="kpi">${loadingBox(2)}</div>`).join("")}</div><div class="card">${loadingBox(6)}</div>`;
  const t = today(), ym = D.ymOf(t), prevYm = D.addMonths(ym, -1);
  const claims = allClaims().filter(c => c.status !== "draft");
  const counted = claims.filter(c => D.COUNTED.includes(c.status));
  // 「今月の申請総額」は利用月（明細の最終利用日の月）で数える。グラフ・詳細画面の絞り込みと同じ基準
  const thisMonth = counted.filter(c => D.ymOf(c.lastDate) === ym), lastMonth = counted.filter(c => D.ymOf(c.lastDate) === prevYm);
  const submitted = claims.filter(c => c.status === "submitted");
  const approved = claims.filter(c => c.status === "approved");
  const scheduled = claims.filter(c => c.status === "scheduled");
  const unpaid = [...approved, ...scheduled];
  const paidThis = claims.filter(c => c.status === "paid" && paidMonth(c) === ym);
  const paidPrev = claims.filter(c => c.status === "paid" && paidMonth(c) === prevYm);
  const cyc = D.nextCycle(t, S.settings);
  const nextSched = scheduled.map(c => c.scheduledPayDate).filter(d => d >= t).sort()[0];
  const dueNext = scheduled.filter(c => c.scheduledPayDate === nextSched);
  const overdue = scheduled.filter(c => c.scheduledPayDate < t);

  // 月別推移（利用日の月・有効な申請）
  const months = D.monthRange(ym, 12);
  const byMonth = new Map(months.map(m => [m, 0]));
  counted.forEach(c => { const m = D.ymOf(c.lastDate); if (byMonth.has(m)) byMonth.set(m, byMonth.get(m) + (c.total | 0)); });
  const chart = barChart(months.map(m => ({ label: `${Number(m.slice(5))}月`, value: byMonth.get(m), current: m === ym, href: `#/analytics?from=${m}&to=${m}&dim=dept` })));

  // 今月（利用月）のカテゴリ別・事業部別
  const monthClaims = counted.filter(c => D.ymOf(c.lastDate) === ym);
  const cat = D.groupSum(D.flattenLines(monthClaims), x => D.lineCategory(x.claim, x.line), x => x.line.amount | 0).slice(0, 7);
  const dept = D.groupSum(monthClaims, c => c.departmentId || "");

  const longList = claims.filter(isLongPending).sort((a, b) => toMs(a.submittedAt) - toMs(b.submittedAt));
  const recent = claims.filter(c => toMs(c.submittedAt)).sort((a, b) => toMs(b.submittedAt) - toMs(a.submittedAt)).slice(0, 8);

  // 管理者へのお知らせ
  const alerts = [];
  const pendingUsers = [...S.users.values()].filter(u => u.status === "pending");
  const noApprover = [...S.users.values()].filter(u => u.status === "active" && u.role === "employee" && (!u.departmentId));
  if (overdue.length) alerts.push(["danger", "alert", `支払予定日を過ぎた未精算が ${overdue.length}件（${D.yen(sumTotal(overdue))}）あります。`, "#/payments?tab=scheduled"]);
  if (pendingUsers.length) alerts.push(["warn", "users", `利用開始を待っている従業員が ${pendingUsers.length}人います。所属と権限を設定してください。`, "#/members?status=pending"]);
  if (longList.length) alerts.push(["warn", "hourglass", `${S.settings.longPendingDays}日以上処理されていない申請が ${longList.length}件あります。`, "#long"]);
  if (cyc.daysToClosing <= (S.settings.deadlineNoticeDays ?? 3)) alerts.push(["info", "calendarClock", `申請の締め日（${fmtDate(cyc.closing, { wd: true })}）まで ${cyc.daysToClosing}日です。次回の定期精算日は ${fmtDate(cyc.payDate, { wd: true })} です。`, "#/payments"]);
  if (noApprover.length) alerts.push(["info", "building", `所属事業部が未設定の従業員が ${noApprover.length}人います。`, "#/members"]);
  const bkDays = S.backupMeta?.at ? Math.floor((Date.now() - S.backupMeta.at) / 86400000) : null;
  if (claims.length && (bkDays === null || bkDays >= 31)) alerts.push(["warn", "shield", bkDays === null ? "まだバックアップを保存していません。「システム設定 → データの保全」から領収書を含めて保存してください。" : `前回のバックアップから${bkDays}日たっています。「システム設定」から保存してください。`, "#/settings"]);
  if (approved.length) alerts.push(["info", "wallet", `承認済みで支払予定日が未設定の申請が ${approved.length}件（${D.yen(sumTotal(approved))}）あります。`, "#/payments?tab=approved"]);

  const kpi = (href, ic, k, v, s) => `<a class="kpi" href="${href}"><span class="k">${icon(ic, "sm")}${k}</span><span class="v amt">${v}</span><span class="s">${s}</span></a>`;
  return `
  <div class="page-head"><div><h2>${esc(S.settings.company || "会社")}の経費状況</h2><p>${fmtMonth(ym)}・${fmtDate(t, { wd: true })}時点。数値を押すと詳細を開きます。</p></div>
    <div class="actions"><a class="btn" href="#/analytics">${icon("chart", "sm")}経費分析</a><a class="btn primary" href="#/approvals">${icon("approve", "sm")}承認待ちを確認</a></div></div>
  ${alerts.length ? `<div class="stack" style="gap:8px">${alerts.slice(0, 4).map(([tone, ic, msg, href]) => `<a class="alert ${tone}" href="${href}" style="text-decoration:none">${icon(ic)}<div class="grow">${esc(msg)}</div>${icon("chevronRight", "sm")}</a>`).join("")}</div>` : ""}
  <div class="kpis">
    ${kpi(`#/claims?month=${ym}`, "file", "今月の申請総額（利用月）", D.yen(sumTotal(thisMonth)), `${thisMonth.length}件・前月比 ${delta(D.pctChange(sumTotal(thisMonth), sumTotal(lastMonth)))}`)}
    ${kpi("#/approvals", "approve", "承認待ち", D.yen(sumTotal(submitted)), `${submitted.length}件${longList.filter(c => c.status === "submitted").length ? `・<span class="tag warn">長期 ${longList.filter(c => c.status === "submitted").length}件</span>` : ""}`)}
    ${kpi("#/payments?tab=approved", "wallet", "未精算（承認済み・支払予定）", D.yen(sumTotal(unpaid)), `${unpaid.length}件・うち予定未設定 ${approved.length}件`)}
    ${kpi("#/payments?tab=paid", "checkCircle", "今月の精算済み", D.yen(sumTotal(paidThis)), `${paidThis.length}件・前月 ${D.yen(sumTotal(paidPrev))}`)}
  </div>
  <div class="grid g-main">
    <section class="card"><div class="card-head"><h3>月別経費推移<span class="sub">利用月・承認待ち以降の申請</span></h3><a class="more" href="#/analytics?dim=month">分析を開く${icon("chevronRight", "sm")}</a></div>
      <div class="card-body">${counted.length ? chart : stateBox({ icon: "chart", title: "まだ申請がありません" })}</div></section>
    <section class="card"><div class="card-head"><h3>支払予定</h3><a class="more" href="#/payments?tab=scheduled">支払・精算管理${icon("chevronRight", "sm")}</a></div>
      <div class="card-body stack" style="gap:12px">
        <div class="pay-card"><span class="muted small">次回の支払（確定分）</span>
          ${nextSched ? `<span class="date">${fmtDate(nextSched, { wd: true })}</span><span>${money(sumTotal(dueNext))}<span class="muted small">・${new Set(dueNext.map(c => c.owner)).size}人 ${dueNext.length}件</span></span>` : `<span class="muted">確定した支払予定はありません</span>`}</div>
        <div class="divider"></div>
        <div class="kv"><span>支払予定の合計</span><b class="amt">${D.yen(sumTotal(scheduled))}</b></div>
        <div class="kv"><span>予定日未設定（承認済み）</span><b class="amt">${D.yen(sumTotal(approved))}</b></div>
        <div class="kv"><span>次の締め日</span><b>${fmtDate(cyc.closing, { wd: true })}</b></div>
        <div class="kv"><span>次回の定期精算日</span><b>${fmtDate(cyc.payDate, { wd: true })}</b></div>
      </div></section>
  </div>
  <div class="grid g-2">
    <section class="card"><div class="card-head"><h3>カテゴリ別の内訳<span class="sub">${fmtMonth(ym)}・利用月</span></h3><a class="more" href="#/analytics?dim=category&from=${ym}&to=${ym}">詳細${icon("chevronRight", "sm")}</a></div>
      <div class="card-body">${hbars(cat.map(x => ({ label: x.key, value: x.amount, sub: `${x.count}件`, href: `#/analytics?dim=category&from=${ym}&to=${ym}` })), { empty: "今月の申請はまだありません" })}</div></section>
    <section class="card"><div class="card-head"><h3>事業部別の支出<span class="sub">${fmtMonth(ym)}・利用月</span></h3><a class="more" href="#/analytics?dim=dept&from=${ym}&to=${ym}">詳細${icon("chevronRight", "sm")}</a></div>
      <div class="card-body">${hbars(dept.map(x => ({ label: deptName(x.key), value: x.amount, sub: `${x.count}件`, href: `#/claims?dept=${encodeURIComponent(x.key)}&month=${ym}` })), { empty: "今月の申請はまだありません" })}</div></section>
  </div>
  <div class="grid g-2">
    <section class="card"><div class="card-head"><h3>直近の経費申請</h3><a class="more" href="#/claims">すべて見る${icon("chevronRight", "sm")}</a></div>
      ${recent.length ? `<div class="list">${recent.map(c => row(c, fmtAgo(c.submittedAt))).join("")}</div>` : stateBox({ icon: "inbox", title: "まだ申請はありません", body: "従業員が申請すると、ここに表示されます。" })}</section>
    <section class="card" id="long"><div class="card-head"><h3>長期間未処理の申請<span class="sub">${S.settings.longPendingDays}日以上</span></h3><a class="more" href="#/settings">基準を変更${icon("chevronRight", "sm")}</a></div>
      ${longList.length ? `<div class="list">${longList.slice(0, 8).map(c => row(c, c.status === "scheduled" ? `予定日超過（${fmtDate(c.scheduledPayDate)}）` : `${ageDays(c.status === "approved" ? c.approvedAt : c.submittedAt)}日経過`)).join("")}</div>` : stateBox({ icon: "checkCircle", title: "滞っている申請はありません" })}</section>
  </div>
  ${S.announcements.length ? `<section class="card"><div class="card-head"><h3>掲示中のお知らせ</h3><a class="more" href="#/notices">管理${icon("chevronRight", "sm")}</a></div><div class="list">${S.announcements.slice(0, 3).map(a => `<div class="list-item"><span class="li-icon">${icon("megaphone")}</span><span class="li-main"><b>${esc(a.title)}</b><span>${esc(a.body)}</span></span>${a.level === "important" ? `<span class="tag danger">重要</span>` : ""}</div>`).join("")}</div></section>` : ""}`;
}
function row(c, side) {
  return `<a class="list-item" href="#/claim/${esc(c.id)}?from=dashboard"><span class="li-icon">${icon(c.kind === "transport" ? "train" : "receipt")}</span>
    <span class="li-main"><b>${esc(claimTitle(c))}</b><span>${esc(userName(c.owner))}・${esc(deptName(c.departmentId))}・${esc(side)}</span></span>
    <span class="li-side">${money(c.total)}${statusBadge(c.status)}</span></a>`;
}

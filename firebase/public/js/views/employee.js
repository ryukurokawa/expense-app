/* 従業員向け：ホーム・精算予定・通知・マイページ */
import { S, userName, deptName, role, markRead, updateMyProfile, makeAvatar, errMsg, today, isAdmin } from "../store.js";
import * as D from "../domain.js";
import { esc, icon, money, fmtDate, fmtDateLong, fmtTs, fmtAgo, toMs, statusBadge, stateBox, loadingBox, toast, dialog, confirmDialog, options, initials, avatar, $, $$, refresh } from "./kit.js";
import { myClaims, claimTitle, periodLabel, expectedPayDate, sumTotal, go } from "./common.js";

const row = (c, from, side) => `<a class="list-item" href="#/claim/${esc(c.id)}?from=${from}"><span class="li-icon">${icon(c.kind === "transport" ? "train" : "receipt")}</span>
  <span class="li-main"><b>${esc(claimTitle(c))}</b><span>${side || `${periodLabel(c)}・${c.lineCount || 0}明細`}</span></span><span class="li-side">${money(c.total)}${statusBadge(c.status)}</span></a>`;

/* ========== ホーム ========== */
export const home = {
  title: () => "ホーム",
  render() {
    if (!S.loaded.claims) return `<section class="card">${loadingBox(6)}</section>`;
    const t = today(), mine = myClaims();
    const by = st => mine.filter(c => c.status === st);
    const action = [...by("returned"), ...by("draft")].sort((a, b) => toMs(b.updatedAt) - toMs(a.updatedAt));
    const pending = by("submitted"), approved = by("approved"), scheduled = by("scheduled");
    const paidThis = by("paid").filter(c => D.ymOf(D.ymd(new Date(toMs(c.paidAt) || 0))) === D.ymOf(t));
    const cyc = D.nextCycle(t, S.settings);
    const next = scheduled.map(c => c.scheduledPayDate).filter(Boolean).sort()[0];
    const recent = mine.filter(c => c.status !== "draft").sort((a, b) => toMs(b.updatedAt) - toMs(a.updatedAt)).slice(0, 6);
    const noDept = !S.me?.departmentId;
    const h = new Date().getHours();
    return `<div class="page-head"><div><h2>${h < 11 ? "おはようございます" : h < 18 ? "こんにちは" : "お疲れさまです"}、${esc(S.me?.name || "")}さん</h2><p>${esc(deptName(S.me?.departmentId))}${S.me?.title ? "・" + esc(S.me.title) : ""}</p></div>
      <div class="actions hide-mobile"><a class="btn" href="#/new/transport">${icon("train", "sm")}交通費申請</a><a class="btn primary" href="#/new">${icon("plus", "sm")}経費申請</a></div></div>
      ${noDept ? `<div class="alert warn">${icon("building")}<div class="grow">所属事業部が未設定です。申請時に事業部を選んでください（管理者に設定を依頼できます）。</div></div>` : ""}
      ${S.announcements.filter(a => a.level === "important").map(a => `<div class="alert danger">${icon("megaphone")}<div class="grow"><b>${esc(a.title)}</b><div style="white-space:pre-wrap">${esc(a.body)}</div></div></div>`).join("")}
      ${cyc.daysToClosing <= (S.settings.deadlineNoticeDays ?? 3) ? `<div class="alert info">${icon("calendarClock")}<div class="grow">今月の締め日は <b>${fmtDate(cyc.closing, { wd: true })}</b>（あと${cyc.daysToClosing}日）です。締め日までの申請は ${fmtDate(cyc.payDate, { wd: true })} に精算予定です。</div></div>` : ""}
      <div class="kpis">
        <a class="kpi" href="#/history?status=submitted"><span class="k">${icon("approve", "sm")}承認待ち</span><span class="v amt">${D.yen(sumTotal(pending))}</span><span class="s">${pending.length}件</span></a>
        <a class="kpi" href="#/schedule"><span class="k">${icon("wallet", "sm")}精算待ち</span><span class="v amt">${D.yen(sumTotal([...approved, ...scheduled]))}</span><span class="s">承認済み ${approved.length}件・予定確定 ${scheduled.length}件</span></a>
        <a class="kpi" href="#/schedule"><span class="k">${icon("calendar", "sm")}次回の精算予定</span><span class="v">${next ? fmtDate(next, { wd: true }) : fmtDate(cyc.payDate, { wd: true })}</span><span class="s">${next ? `${D.yen(sumTotal(scheduled.filter(c => c.scheduledPayDate === next)))}（確定）` : "定期精算日（見込み）"}</span></a>
        <a class="kpi" href="#/history?status=paid"><span class="k">${icon("checkCircle", "sm")}今月の精算済み</span><span class="v amt">${D.yen(sumTotal(paidThis))}</span><span class="s">${paidThis.length}件</span></a>
      </div>
      <div class="grid g-2">
        <a class="card" href="#/new" style="text-decoration:none;color:inherit"><div class="card-body inline" style="flex-wrap:nowrap"><span class="li-icon" style="width:44px;height:44px;border-radius:8px;display:grid;place-items:center;background:var(--accent-soft);color:var(--accent)">${icon("camera", "lg")}</span><div class="cell-main"><b>経費を申請する</b><span>領収書を撮影して、利用日・金額・目的を入力</span></div>${icon("chevronRight")}</div></a>
        <a class="card" href="#/new/transport" style="text-decoration:none;color:inherit"><div class="card-body inline" style="flex-wrap:nowrap"><span class="li-icon" style="width:44px;height:44px;border-radius:8px;display:grid;place-items:center;background:var(--sched-bg);color:var(--sched)">${icon("train", "lg")}</span><div class="cell-main"><b>交通費を申請する</b><span>区間・運賃を入力。複数日分をまとめて申請</span></div>${icon("chevronRight")}</div></a>
      </div>
      ${action.length ? `<section class="card"><div class="card-head"><h3>${icon("alertCircle")}対応が必要な申請<span class="badge count">${action.length}</span></h3></div><div class="list">${action.slice(0, 6).map(c => row(c, "home", c.status === "returned" ? `差し戻し：${esc((c.decisionComment || "").slice(0, 40))}` : `下書き・${fmtAgo(c.updatedAt)}に保存`)).join("")}</div></section>` : ""}
      <div class="grid g-main">
        <section class="card"><div class="card-head"><h3>最近の申請</h3><a class="more" href="#/history">すべて見る${icon("chevronRight", "sm")}</a></div>
          ${recent.length ? `<div class="list">${recent.map(c => row(c, "home")).join("")}</div>` : stateBox({ icon: "receipt", title: "まだ申請はありません", body: "「経費を申請する」から最初の申請を作成しましょう。", action: `<a class="btn primary" href="#/new">${icon("plus", "sm")}経費申請</a>` })}</section>
        <section class="card"><div class="card-head"><h3>${icon("megaphone")}お知らせ</h3></div>
          ${S.announcements.length ? `<div class="list">${S.announcements.slice(0, 5).map(a => `<div class="list-item" style="align-items:flex-start"><span class="li-main"><b style="white-space:normal">${a.level === "important" ? `<span class="tag danger">重要</span> ` : ""}${esc(a.title)}</b><span style="white-space:normal">${esc(a.body)}</span><span>${fmtTs(a.createdAt)}</span></span></div>`).join("")}</div>` : stateBox({ icon: "megaphone", title: "お知らせはありません" })}</section>
      </div>`;
  },
};

/* ========== 精算予定 ========== */
export const schedule = {
  title: () => "精算予定",
  render() {
    if (!S.loaded.claims) return `<section class="card">${loadingBox(5)}</section>`;
    const t = today(), mine = myClaims();
    const open = mine.filter(c => ["submitted", "approved", "scheduled"].includes(c.status));
    const groups = new Map();
    open.forEach(c => { const e = expectedPayDate(c); const k = `${e.date}|${e.fixed && c.status === "scheduled" ? 1 : 0}`; const g = groups.get(k) || []; g.push(c); groups.set(k, g); });
    const keys = [...groups.keys()].sort();
    const paid = mine.filter(c => c.status === "paid").sort((a, b) => toMs(b.paidAt) - toMs(a.paidAt)).slice(0, 10);
    const cyc = D.nextCycle(t, S.settings);
    const s = S.settings;
    return `<div class="page-head"><div><h2>精算予定</h2><p>あなたの経費がいつ精算されるかの見通しです。受取方法：${esc(D.PAYOUT_METHODS[S.me?.payoutMethod || "bank"])}</p></div></div>
      <div class="alert info">${icon("info")}<div class="grow">${s.closingDay >= 31 ? "月末" : s.closingDay + "日"}締め・${["当月", "翌月", "翌々月"][s.payMonthOffset]}${s.payDay >= 31 ? "末日" : s.payDay + "日"}精算です（休日の場合は${s.holidayRule === "after" ? "翌" : "前"}営業日）。次の締め日は <b>${fmtDate(cyc.closing, { wd: true })}</b>、その分の精算日は <b>${fmtDate(cyc.payDate, { wd: true })}</b> の予定です。承認が締め日に間に合わない場合は、次回にずれることがあります。</div></div>
      ${keys.length ? keys.map(k => {
        const [d, fixed] = k.split("|"); const list = groups.get(k);
        return `<section class="card"><div class="card-head"><h3>${icon("calendar")}${fmtDateLong(d)}</h3><div class="inline">${fixed === "1" ? `<span class="badge t-accent">支払予定（確定）</span>` : `<span class="badge t-neutral">見込み</span>`}<b class="amt">${D.yen(sumTotal(list))}</b></div></div>
          <div class="list">${list.map(c => row(c, "schedule", c.status === "submitted" ? "承認待ち・承認後に確定します" : c.status === "approved" ? "承認済み・支払日の確定待ち" : `${esc(D.PAYOUT_METHODS[c.payMethod] || "")}で精算予定${c.adhoc ? "（臨時）" : ""}`)).join("")}</div></section>`;
      }).join("") : `<section class="card">${stateBox({ icon: "calendarClock", title: "精算待ちの申請はありません", body: "申請が承認されると、ここに精算予定日を表示します。" })}</section>`}
      <section class="card"><div class="card-head"><h3>最近の精算</h3><a class="more" href="#/history?status=paid">すべて見る${icon("chevronRight", "sm")}</a></div>
        ${paid.length ? `<div class="list">${paid.map(c => row(c, "schedule", `${fmtTs(c.paidAt)} 精算・${esc(D.PAYOUT_METHODS[c.payMethod] || "")}`)).join("")}</div>` : stateBox({ icon: "checkCircle", title: "精算済みの申請はまだありません" })}</section>`;
  },
};

/* ========== 通知 ========== */
const ns = { filter: "all" };
const NICON = { comment: "mail", submitted: "send", approved: "checkCircle", returned: "undo", rejected: "ban", scheduled: "calendar", paid: "banknote", deadline: "calendarClock", announcement: "megaphone", withdrawn: "undo", activated: "user" };
export const notifications = {
  title: () => "通知",
  render() {
    const list = S.notifications.filter(n => ns.filter === "all" || !n.read);
    const unread = S.notifications.filter(n => !n.read).length;
    return `<div class="page-head"><div><h2>通知</h2><p>申請の提出・承認・差し戻し・支払予定・精算完了・締め日などをお知らせします。</p></div>
      <div class="actions">${unread ? `<button class="btn" data-readall>${icon("check", "sm")}すべて既読にする</button>` : ""}</div></div>
      <section class="card"><div class="tabs" role="tablist"><button role="tab" data-nf="all" aria-selected="${ns.filter === "all"}">すべて</button><button role="tab" data-nf="unread" aria-selected="${ns.filter === "unread"}">未読<span class="badge plain t-neutral" style="height:18px;padding:0 6px">${unread}</span></button></div>
        ${list.length ? list.slice(0, 200).map(n => `<a class="notice-row${n.read ? "" : " unread"}" href="${n.claimId ? `#/claim/${esc(n.claimId)}?from=notifications` : "#/notifications"}" data-nid="${esc(n.id)}">
          <span class="li-icon">${icon(NICON[n.type] || "bell")}</span><span class="li-main" style="flex:1;min-width:0;display:flex;flex-direction:column"><span class="nt">${esc(n.title)}</span>${n.body ? `<span class="nb">${esc(n.body)}</span>` : ""}<span class="nw">${esc(n.fromName && n.fromName !== "システム" ? n.fromName + "・" : "")}${fmtAgo(n.createdAt)}</span></span></a>`).join("")
          : stateBox({ icon: "bell", title: ns.filter === "unread" ? "未読の通知はありません" : "通知はまだありません" })}</section>`;
  },
  mount(root) {
    $$("[data-nf]", root).forEach(b => b.onclick = () => { ns.filter = b.dataset.nf; refresh(); });
    const ra = $("[data-readall]", root); if (ra) ra.onclick = async () => { try { await markRead(S.notifications.filter(n => !n.read).map(n => n.id)); toast("すべて既読にしました"); } catch (e) { toast(errMsg(e), "error"); } };
    $$("[data-nid]", root).forEach(a => a.addEventListener("click", () => { const n = S.notifications.find(x => x.id === a.dataset.nid); if (n && !n.read) markRead([n.id]).catch(() => { }); }));
  },
};

/* ========== マイページ ========== */
export const me = {
  title: () => "マイページ",
  narrow: true,
  render() {
    const u = S.me || {};
    return `<div class="page-head"><div><h2>マイページ</h2><p>登録情報と精算の受取方法を確認できます。所属・権限・承認担当者の変更は管理者に依頼してください。</p></div></div>
      <section class="card"><div class="card-body inline" style="gap:14px;flex-wrap:nowrap"><button class="avatar-edit" data-avatar title="プロフィール画像を変更" aria-label="プロフィール画像を変更">${avatar(u, "xl")}<span class="avatar-cam">${icon("camera", "sm")}</span></button>
        <div class="cell-main"><b style="font-size:16px">${esc(u.name)}</b><span>${esc(u.email)}</span>
          <span class="inline" style="gap:6px;margin-top:6px"><button class="btn sm" data-avatar>${icon("camera", "sm")}${u.avatar ? "画像を変更" : "画像を設定"}</button>${u.avatar ? `<button class="btn sm ghost" data-avatar-del>画像を削除</button>` : ""}</span></div>
        <button class="btn sm right" data-editname>${icon("pencil", "sm")}氏名を変更</button>
        <input type="file" id="avFile" accept="image/*" hidden></div>
        <div class="card-body" style="border-top:1px solid var(--border)"><dl class="dl">
          <dt>所属事業部</dt><dd>${esc(deptName(u.departmentId))}</dd><dt>役職</dt><dd>${esc(u.title || "—")}</dd>
          <dt>従業員番号</dt><dd>${esc(u.employeeNo || "—")}</dd><dt>権限</dt><dd>${esc(D.ROLES[role()]?.label || "")}</dd>
          <dt>承認担当者</dt><dd>${u.approverId ? esc(userName(u.approverId)) : "管理者"}</dd>
          <dt>受取方法</dt><dd><select id="mePay" style="height:34px;border:1px solid var(--border-strong);border-radius:6px;padding:0 8px">${options(D.PAYOUT_METHODS, u.payoutMethod || "bank")}</select></dd>
        </dl></div></section>
      <section class="card"><div class="card-head"><h3>${icon("lock")}セキュリティ</h3></div><div class="card-body stack" style="gap:10px">
        <p style="margin:0" class="small">パスワードを変更するには、登録メールアドレスに再設定用のリンクを送ります。</p>
        <div class="inline"><button class="btn" data-reset>${icon("mail", "sm")}パスワード再設定メールを送る</button><button class="btn danger" data-logout>${icon("logout", "sm")}ログアウト</button></div>
        <p class="hint" style="margin:0">口座情報はこのアプリには保存しません。振込先の登録・変更は経理担当に直接お伝えください。</p></div></section>`;
  },
  mount(root) {
    $("#mePay", root).onchange = async e => { try { await updateMyProfile({ payoutMethod: e.target.value }); toast("受取方法を変更しました"); } catch (err) { toast(errMsg(err), "error"); } };
    $("[data-editname]", root).onclick = async () => {
      const r = await dialog({ title: "氏名を変更", fields: `<div class="field"><label for="nn">氏名</label><input type="text" id="nn" name="name" value="${esc(S.me?.name || "")}" maxlength="40"></div>`, ok: "保存", validate: d => !d.name });
      if (!r) return; try { await updateMyProfile({ name: r.name }); toast("氏名を変更しました"); } catch (e) { toast(errMsg(e), "error"); }
    };
    const file = $("#avFile", root);
    $$("[data-avatar]", root).forEach(b => b.onclick = () => file.click());
    file.onchange = async () => {
      const f = file.files?.[0]; file.value = ""; if (!f) return;
      try { await updateMyProfile({ avatar: await makeAvatar(f) }); toast("プロフィール画像を設定しました"); }
      catch (e) { toast({ "avatar/type": "画像ファイルを選んでください", "avatar/size": "画像が大きすぎます。別の画像をお試しください", "avatar/decode": "この画像は読み込めませんでした。JPEG か PNG をお試しください" }[e?.code] || errMsg(e), "error"); }
    };
    const del = $("[data-avatar-del]", root);
    if (del) del.onclick = async () => { if (!await confirmDialog("プロフィール画像を削除しますか？", "頭文字の表示に戻ります。", { ok: "削除する", danger: true })) return; try { await updateMyProfile({ avatar: null }); toast("プロフィール画像を削除しました"); } catch (e) { toast(errMsg(e), "error"); } };
    $("[data-reset]", root).onclick = async () => { try { await S.fb.sendPasswordResetEmail(S.auth, S.me.email); toast("再設定メールを送りました"); } catch (e) { toast("送信できませんでした。時間をおいてお試しください", "error"); } };
    $("[data-logout]", root).onclick = async () => { if (await confirmDialog("ログアウトしますか？", "", { ok: "ログアウト" })) S.fb.signOut(S.auth); };
  },
};
export { isAdmin, go };

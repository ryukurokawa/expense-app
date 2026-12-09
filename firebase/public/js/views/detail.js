/* 申請の詳細：内容・領収書・進捗・処理履歴と、権限に応じた操作 */
import { S, userName, userOf, deptName, actor, transition, deleteDraft, loadAudit, loadComments, addComment, markCommentsSeen, receiptUrl, errMsg, isAdmin, today } from "../store.js";
import * as D from "../domain.js";
import { esc, icon, money, fmtDate, fmtDateLong, fmtTs, toMs, statusBadge, stateBox, loadingBox, toast, dialog, confirmDialog, openViewer, options, avatar, $, $$, refresh } from "./kit.js";
import { allClaims, claimTitle, kindLabel, periodLabel, expectedPayDate, submittedDate, go } from "./common.js";

let auditCache = { id: null, rev: -1, list: null, error: null };
let cmtTarget = { id: null, line: "" }; // 画面が再描画されても、選んだコメントの対象を保つ
let commentCache = { id: null, count: -1, list: null };
/* 明細の呼び名（コメントの対象表示用） */
export const lineLabel = (c, l, i) => `明細${i + 1}（${c.kind === "transport" ? `${l.from || ""}→${l.to || ""}` : (l.category || l.payee || "")} ${D.yen(l.amount)}）`;
const lineCommentCount = (list, lid) => (list || []).filter(x => x.lineId === lid).length;
const FROM = { claims: ["経費申請管理", "#/claims"], transport: ["交通費管理", "#/transport"], approvals: ["承認待ち", "#/approvals"], payments: ["支払・精算管理", "#/payments"], dashboard: ["ダッシュボード", "#/dashboard"], history: ["申請履歴", "#/history"], schedule: ["精算予定", "#/schedule"], home: ["ホーム", "#/home"], notifications: ["通知", "#/notifications"] };

export const claimDetail = {
  title: p => { const c = S.claims.get(p.id); return c ? `申請 ${c.no}` : "申請の詳細"; },
  crumb: p => { const f = FROM[p.from] || (isAdmin() ? FROM.claims : FROM.history); return `<a href="${f[1]}">${f[0]}</a>${icon("chevronRight", "sm")}`; },
  render(p) {
    const c = S.claims.get(p.id);
    if (!c) return `<section class="card">${S.loaded.claims ? stateBox({ icon: "alertCircle", title: "申請が見つかりません", body: "削除されたか、閲覧する権限がありません。", action: `<a class="btn" href="#/">ホームへ戻る</a>` }) : loadingBox(6)}</section>`;
    const a = actor(), st = S.settings;
    const can = act => D.canTransition(act, c, a, st);
    const mine = c.owner === S.uid;
    const exp = expectedPayDate(c);
    const dupes = D.findDuplicates(c, allClaims().filter(o => o.owner === c.owner));
    const flags = [];
    if (c.status === "returned" || c.status === "rejected") flags.push(`<div class="alert ${c.status === "rejected" ? "danger" : "warn"}">${icon(c.status === "rejected" ? "ban" : "undo")}<div class="grow"><b>${c.status === "rejected" ? "却下されました" : "差し戻されました"}</b>（${esc(userName(c.decidedBy))}・${fmtTs(c.decidedAt)}）<div style="white-space:pre-wrap;margin-top:4px">${esc(c.decisionComment)}</div>${mine && c.status === "returned" ? `<div style="margin-top:6px">内容を修正して再申請してください。</div>` : ""}</div></div>`);
    if (dupes.length && c.status !== "paid") flags.push(`<div class="alert warn">${icon("copy")}<div class="grow"><b>二重申請の可能性</b>：利用日・金額・支払先が同じ明細が別の申請にあります（${dupes.map(d => `<a href="#/claim/${esc(d.claim.id)}">${esc(d.claim.no)}</a>`).join("、")}）。</div></div>`);
    if (c.status === "scheduled" && c.scheduledPayDate < today()) flags.push(`<div class="alert danger">${icon("alert")}<div class="grow">支払予定日（${fmtDate(c.scheduledPayDate)}）を過ぎていますが、精算完了になっていません。</div></div>`);
    if (c.owner === S.uid && c.status === "submitted" && !S.settings.allowSelfApprove && isAdmin()) flags.push(`<div class="alert info">${icon("info")}<div class="grow">自分の申請は承認できません。ほかの承認者が処理します。</div></div>`);
    const missingRc = (c.lines || []).filter(l => D.needsReceipt(l, c.kind, st) && !l.receiptId).length;
    if (missingRc && c.status !== "draft") flags.push(`<div class="alert warn">${icon("receipt")}<div class="grow">領収書が必要な明細のうち ${missingRc}件に添付がありません。</div></div>`);

    // 進捗
    const flowIdx = D.FLOW.indexOf(c.status);
    const offFlow = !D.FLOW.includes(c.status);
    const stepDate = { draft: c.createdAt, submitted: c.submittedAt, approved: c.approvedAt, scheduled: c.scheduledPayDate, paid: c.paidAt };
    const stepper = `<div class="stepper" aria-label="進捗">${D.FLOW.map((s, i) => {
      const cls = offFlow ? (i <= 1 ? "done" : "") : i < flowIdx ? "done" : i === flowIdx ? (s === "paid" ? "done" : "current") : "";
      const dt = stepDate[s]; const lbl = s === "scheduled" && c.scheduledPayDate ? fmtDate(c.scheduledPayDate) : (toMs(dt) && cls ? fmtDate(new Date(toMs(dt))) : "");
      return `<div class="step ${cls}"><span class="dotc">${cls === "done" ? icon("check", "sm") : ""}</span>${D.STATUS[s].label}<small>${lbl}</small></div>`;
    }).join("")}</div>`;

    const lines = c.lines || [];
    const linesHtml = c.kind === "transport"
      ? `<div class="table-wrap"><table class="tbl"><thead><tr><th>利用日</th><th>区間</th><th>交通機関</th><th class="r">片道運賃</th><th>回数</th><th>利用目的</th><th>領収書</th><th>コメント</th><th class="r">金額</th></tr></thead><tbody>
        ${lines.map((l, i) => `<tr><td class="num small">${(l.dates?.length ? l.dates : [l.date]).map(d => fmtDate(d)).join("<br>")}</td><td>${esc(l.from)} → ${esc(l.to)}</td><td>${esc(D.TRANSIT_MODES[l.mode] || "")}</td>
          <td class="r amt">${D.yen(l.fare)}</td><td class="small">${esc(D.TRIP[l.trip] || "")}×${l.dates?.length || 1}日</td><td>${esc(l.purpose)}</td><td>${rcCell(l, i)}</td><td>${lcCell(c, l, i)}</td><td class="r">${money(l.amount)}</td></tr>`).join("")}
        </tbody><tfoot><tr><td colspan="8">合計（${lines.length}明細）</td><td class="r amt">${D.yen(c.total)}</td></tr></tfoot></table></div>`
      : `<div class="table-wrap"><table class="tbl"><thead><tr><th>利用日</th><th>カテゴリ</th><th>支払先</th><th>利用目的</th><th>支払方法</th><th>税率</th><th>領収書</th><th>コメント</th><th class="r">金額</th></tr></thead><tbody>
        ${lines.map((l, i) => `<tr><td class="num small">${fmtDate(l.date)}</td><td>${esc(l.category)}</td><td><div class="cell-main"><b>${esc(l.payee)}</b>${l.invoiceNo ? `<span class="num">${esc(l.invoiceNo)}</span>` : ""}</div></td>
          <td><div class="cell-main" style="white-space:normal"><span style="color:var(--text);font-size:13.5px">${esc(l.purpose)}</span>${l.note ? `<span>${esc(l.note)}</span>` : ""}</div></td><td class="small">${esc(D.PAY_METHODS[l.payMethod] || "")}</td>
          <td class="small">${esc(D.TAX[l.taxRate || "10"])}${l.taxRate === "mix" ? `<br><span class="muted">8%：${D.yen(l.amount8)}</span>` : ""}</td><td>${rcCell(l, i)}</td><td>${lcCell(c, l, i)}</td><td class="r">${money(l.amount)}</td></tr>`).join("")}
        </tbody><tfoot><tr><td colspan="8">合計（${lines.length}明細）</td><td class="r amt">${D.yen(c.total)}</td></tr></tfoot></table></div>`;

    // 操作パネル
    const acts = [];
    if (can("approve") || can("return") || can("reject")) acts.push(`<div class="card"><div class="card-head"><h3>${icon("approve")}承認</h3></div><div class="card-body form">
      <div class="field"><label for="dc">コメント</label><textarea id="dc" maxlength="1000" rows="3" placeholder="差し戻し・却下の場合は理由を入力してください"></textarea><span class="err" id="dc-err"></span></div>
      <div class="inline"><button class="btn primary" data-do="approve">${icon("check", "sm")}承認する</button><button class="btn" data-do="return">${icon("undo", "sm")}差し戻す</button><button class="btn danger" data-do="reject">${icon("ban", "sm")}却下</button></div>
      <span class="hint">承認しても精算済みにはなりません。支払予定日は承認後に設定します。差し戻しは修正・再申請が可能、却下は再申請できません。</span></div></div>`);
    if (can("schedule") || can("pay") || can("unschedule") || can("unpay") || can("unapprove")) acts.push(`<div class="card"><div class="card-head"><h3>${icon("wallet")}支払・精算</h3></div><div class="card-body stack" style="gap:10px">
      ${c.status === "approved" ? `<div class="kv"><span>規定の支払日</span><b>${fmtDate(exp.date, { wd: true })}</b></div>` : ""}
      ${c.scheduledPayDate ? `<div class="kv"><span>支払予定日</span><b>${fmtDate(c.scheduledPayDate, { wd: true })}${c.adhoc ? `<span class="tag" style="margin-left:6px">臨時</span>` : ""}</b></div><div class="kv"><span>精算方法</span><b>${esc(D.PAYOUT_METHODS[c.payMethod] || "")}</b></div>` : ""}
      ${c.status === "paid" ? `<div class="kv"><span>精算日時</span><b>${fmtTs(c.paidAt)}</b></div>${c.payRef ? `<div class="kv"><span>支払記録</span><b>${esc(c.payRef)}</b></div>` : ""}` : ""}
      <div class="inline">
        ${can("schedule") ? `<button class="btn ${c.status === "approved" ? "primary" : ""}" data-do="schedule">${icon("calendar", "sm")}${c.status === "scheduled" ? "予定を変更" : "支払予定日を設定"}</button>` : ""}
        ${can("pay") ? `<button class="btn primary" data-do="pay">${icon("checkCircle", "sm")}精算完了にする</button>` : ""}
        ${can("unschedule") ? `<button class="btn ghost" data-do="unschedule">予定を解除</button>` : ""}
        ${can("unpay") ? `<button class="btn ghost" data-do="unpay">${icon("undo", "sm")}精算完了を取り消す</button>` : ""}
        ${can("unapprove") ? `<button class="btn ghost" data-do="unapprove">${icon("undo", "sm")}承認を取り消す</button>` : ""}
      </div></div></div>`);
    if (mine) {
      const b = [];
      if (D.editableByOwner(c.status)) b.push(`<a class="btn primary" href="#/edit/${esc(c.id)}">${icon("pencil", "sm")}${c.status === "draft" ? "編集・申請" : "修正して再申請"}</a>`);
      if (can("withdraw")) b.push(`<button class="btn" data-do="withdraw">${icon("undo", "sm")}申請を取り下げる</button>`);
      if (c.status === "draft" && !c.submittedAt) b.push(`<button class="btn danger" data-do="delete">${icon("trash", "sm")}下書きを削除</button>`);
      if (b.length) acts.push(`<div class="card"><div class="card-body inline">${b.join("")}</div></div>`);
    }
    const payInfo = ["submitted", "approved", "scheduled"].includes(c.status)
      ? `<div class="kv"><span>${exp.fixed ? "支払予定日" : "支払予定日（見込み）"}</span><b>${fmtDate(exp.date, { wd: true })}</b></div>` : "";

    const audit = auditCache.id === c.id && auditCache.rev === c.rev ? auditCache : null;
    return `
    <div class="page-head"><div><div class="inline" style="gap:10px"><h2>${esc(claimTitle(c))}</h2>${statusBadge(c.status)}</div>
      <p class="num">${esc(c.no)}・${kindLabel(c)}・${esc(userName(c.owner))}</p></div>
      <div class="actions"><a class="btn ghost" href="javascript:history.back()">${icon("chevronLeft", "sm")}戻る</a></div></div>
    ${flags.join("")}
    <div class="detail-grid">
      <div class="stack">
        <section class="card"><div class="card-body stack">
          <div class="amount-hero"><b>${D.yen(c.total)}</b><span class="muted">${lines.length}明細・${periodLabel(c)}</span></div>
          ${stepper}
          <dl class="dl">
            <dt>申請者</dt><dd class="inline" style="gap:6px;flex-wrap:nowrap">${avatar(userOf(c.owner), "sm")}${esc(userName(c.owner))}${S.users.get(c.owner)?.title ? `<span class="muted small">（${esc(S.users.get(c.owner).title)}）</span>` : ""}</dd>
            <dt>事業部</dt><dd>${esc(deptName(c.departmentId))}</dd>
            <dt>区分</dt><dd>${kindLabel(c)}</dd>
            <dt>申請日時</dt><dd class="num">${fmtTs(c.submittedAt)}</dd>
            <dt>承認担当</dt><dd>${c.approverId ? esc(userName(c.approverId)) : "管理者"}</dd>
            ${c.approvedAt ? `<dt>承認</dt><dd>${esc(userName(c.approvedBy))}・<span class="num">${fmtTs(c.approvedAt)}</span></dd>` : ""}
            ${c.desiredPayDate ? `<dt>精算希望日</dt><dd>${fmtDateLong(c.desiredPayDate)}</dd>` : ""}
            ${c.note ? `<dt>備考</dt><dd style="white-space:pre-wrap">${esc(c.note)}</dd>` : ""}
          </dl></div></section>
        <section class="card"><div class="card-head"><h3>明細</h3><span class="sub">領収書を押すと拡大表示します</span></div>${linesHtml}</section>
        <section class="card"><div class="card-head"><h3>コメント</h3><span class="sub">申請者・承認担当者・管理者のやり取り。送信後は変更できません</span></div><div class="card-body stack" style="gap:12px">
          <div id="commentBox">${commentCache.id === c.id && commentCache.list ? comments(commentCache.list) : loadingBox(2)}</div>
          <div class="field"><label for="cmtLine">コメントの対象</label><select id="cmtLine">${options([["", "申請全体"], ...lines.map((l, i) => [l.id || "", lineLabel(c, l, i)])], cmtTarget.id === c.id ? cmtTarget.line : "")}</select></div>
          <div class="field"><label for="cmt" class="sr-only">コメント</label><textarea id="cmt" maxlength="1000" rows="2" placeholder="質問や補足を入力（関係者に通知されます）"></textarea></div>
          <div><button class="btn sm" id="cmtSend">${icon("send", "sm")}コメントを送る</button></div></div></section>
        <section class="card"><div class="card-head"><h3>処理履歴</h3><span class="sub">変更・削除できない監査ログ</span></div><div class="card-body" id="auditBox">
          ${audit ? (audit.error ? `<span class="muted">${esc(audit.error)}</span>` : timeline(audit.list)) : loadingBox(3)}</div></section>
      </div>
      <div class="stack">
        ${acts.join("")}
        <section class="card"><div class="card-head"><h3>${icon("calendarClock")}精算の見通し</h3></div><div class="card-body">
          ${payInfo}<div class="kv"><span>状態</span><b>${D.STATUS[c.status].label}</b></div>
          ${c.status === "paid" ? `<div class="kv"><span>精算日</span><b>${fmtTs(c.paidAt)}</b></div>` : ""}
          <p class="hint" style="margin:8px 0 0">${({ draft: "申請すると承認担当者に届きます。", submitted: "承認されると、締め日に応じて支払予定日が決まります。", approved: "管理者が支払予定日を確定すると通知が届きます。", scheduled: "支払予定日に精算されます。", paid: "精算が完了しています。", returned: "修正して再申請してください。", rejected: "この申請は精算されません。", withdrawn: "取り下げた申請です。修正して再申請できます。" })[c.status]}</p>
        </div></section>
      </div>
    </div>`;
  },
  mount(root, p) {
    const c = S.claims.get(p.id); if (!c) return;
    if (!(auditCache.id === c.id && auditCache.rev === c.rev)) {
      const want = { id: c.id, rev: c.rev };
      loadAudit(c).then(list => { auditCache = { ...want, list, error: null }; }).catch(e => { auditCache = { ...want, list: [], error: "履歴を読み込めませんでした" }; console.warn(e); })
        .finally(() => { const box = $("#auditBox"); if (box && S.claims.get(p.id)?.rev === want.rev) box.innerHTML = auditCache.error ? `<span class="muted">${auditCache.error}</span>` : timeline(auditCache.list); });
    }
    $$("[data-rc]", root).forEach(b => b.onclick = async () => {
      const l = c.lines[Number(b.dataset.rc)]; b.disabled = true;
      try { const r = await receiptUrl(l.receiptId); if (!r) throw new Error(); openViewer(r); } catch (e) { toast("領収書を読み込めませんでした", "error"); } finally { b.disabled = false; }
    });
    $$("[data-do]", root).forEach(b => b.onclick = () => act(b.dataset.do, c, b));
    markCommentsSeen(c);
    const showComments = () => loadComments(c.id).then(list => {
      commentCache = { id: c.id, count: c.commentCount | 0, list };
      const box = $("#commentBox"); if (box) box.innerHTML = comments(list);
      $$("[data-lc]").forEach(el => { const n = lineCommentCount(list, el.dataset.lc); el.querySelector("span").textContent = n ? String(n) : ""; });
    }).catch(() => { const box = $("#commentBox"); if (box) box.innerHTML = `<span class="muted">コメントを読み込めませんでした</span>`; });
    // ほかの人がコメントすると件数が変わるので、そのときだけ読み直す
    if (commentCache.id !== c.id || commentCache.count !== (c.commentCount | 0)) showComments();
    $("#cmtLine", root).onchange = e => { cmtTarget = { id: c.id, line: e.target.value }; };
    $$("[data-lc]", root).forEach(b => b.onclick = () => { const sel = $("#cmtLine"); sel.value = b.dataset.lc; cmtTarget = { id: c.id, line: sel.value }; $("#cmt").scrollIntoView({ block: "center" }); $("#cmt").focus(); });
    $("#cmtSend", root).onclick = async e => {
      const ta = $("#cmt"), body = ta.value.trim(); if (!body) { ta.focus(); return; }
      e.currentTarget.disabled = true;
      const lid = $("#cmtLine").value, idx = (c.lines || []).findIndex(l => l.id === lid);
      const line = lid && idx >= 0 ? { id: lid, label: `明細${idx + 1}` } : null;
      try { await addComment(c, body, line); ta.value = ""; $("#cmtLine").value = ""; cmtTarget = { id: null, line: "" }; toast("コメントを送りました"); } catch (err) { toast(errMsg(err), "error"); } finally { const b = $("#cmtSend"); if (b) b.disabled = false; }
    };
  },
};
function comments(list) {
  if (!list.length) return `<span class="muted small">まだコメントはありません</span>`;
  return `<ul class="timeline">${list.map(x => `<li>${avatar({ ...userOf(x.author), name: x.authorName || userName(x.author) }, "tdot")}<div><div><b>${esc(x.authorName || userName(x.author))}</b>　<span class="when">${fmtTs(x.at)}</span>${x.lineLabel ? `　<span class="tag">${esc(x.lineLabel)}</span>` : ""}</div><div class="comment">${esc(x.body)}</div></div></li>`).join("")}</ul>`;
}
function lcCell(c, l, i) {
  const n = commentCache.id === c.id ? lineCommentCount(commentCache.list, l.id) : 0;
  return `<button class="btn sm ghost" data-lc="${esc(l.id || "")}" aria-label="明細${i + 1}にコメント" title="この明細にコメント">${icon("message", "sm")}<span>${n || ""}</span></button>`;
}
function rcCell(l, i) {
  if (!l.receiptId) return `<span class="muted small">なし</span>`;
  return `<button class="btn sm" data-rc="${i}" aria-label="領収書を拡大表示">${icon(l.receiptType === "application/pdf" ? "file" : "zoomIn", "sm")}表示</button>`;
}
const ACT_ICON = { create: "file", save: "save", submit: "send", resubmit: "send", edit: "pencil", withdraw: "undo", approve: "check", return: "undo", reject: "ban", unapprove: "undo", schedule: "calendar", reschedule: "calendar", unschedule: "calendar", pay: "checkCircle", unpay: "undo" };
function timeline(list) {
  if (!list || !list.length) return `<span class="muted">履歴はありません</span>`;
  return `<ul class="timeline">${list.map(a => `<li><span class="tdot">${icon(ACT_ICON[a.action] || "clock")}</span><div>
    <div><b>${esc(D.ACTION_LABEL[a.action] || a.action)}</b>　${esc(a.actorName || userName(a.actor))}</div><div class="when">${fmtTs(a.at)}${a.to ? `・${esc(D.STATUS[a.to]?.label || a.to)}` : ""}${a.amount ? `・${D.yen(a.amount)}` : ""}</div>
    ${a.comment ? `<div class="comment">${esc(a.comment)}</div>` : ""}
    ${a.changes?.length ? `<div class="changes">${a.changes.map(x => `<span>${esc(x.f)}：${esc(x.o || "（なし）")} → <b>${esc(x.n || "（なし）")}</b></span>`).join("")}</div>` : ""}</div></li>`).join("")}</ul>`;
}

/* 操作の実行（確認ダイアログ → 書き込み） */
export async function act(kind, c, btn) {
  const comment = ($("#dc")?.value || "").trim();
  const run = async (fn, msg) => {
    if (btn) { btn.disabled = true; btn.dataset.label = btn.innerHTML; btn.innerHTML = `<span class="spin"></span>処理中…`; }
    try { await fn(); toast(msg); refresh(); }
    catch (e) { toast(errMsg(e), "error"); if (btn) { btn.disabled = false; btn.innerHTML = btn.dataset.label; } }
  };
  if (kind === "approve") return run(() => transition(c, "approve", { comment }), "承認しました");
  if (kind === "return" || kind === "reject") {
    if (!comment) { const e = $("#dc-err"); if (e) e.textContent = kind === "return" ? "差し戻しの理由を入力してください" : "却下の理由を入力してください"; $("#dc")?.focus(); return; }
    if (kind === "reject" && !await confirmDialog("この申請を却下しますか？", "却下した申請は再申請できません。修正を求める場合は「差し戻す」を使ってください。", { ok: "却下する", danger: true })) return;
    return run(() => transition(c, kind, { comment }), kind === "return" ? "差し戻しました" : "却下しました");
  }
  if (kind === "schedule") {
    const r = await scheduleDialog([c]); if (!r) return;
    return run(() => transition(c, "schedule", r), "支払予定日を設定しました");
  }
  if (kind === "pay") {
    const r = await dialog({ title: "精算完了にしますか？", body: `${esc(userName(c.owner))}さんへ ${D.yen(c.total)} を${esc(D.PAYOUT_METHODS[c.payMethod] || "")}で支払ったことを記録します。`, fields: `<div class="field"><label for="pr">支払記録（任意）</label><input type="text" id="pr" name="payRef" maxlength="100" placeholder="例：11/25 振込済み・○○銀行"></div>`, ok: "精算完了にする" });
    if (!r) return;
    return run(() => transition(c, "pay", { payRef: r.payRef }), "精算完了にしました");
  }
  const simple = {
    unschedule: ["支払予定を解除しますか？", "承認済みの状態に戻ります。", "解除する", "支払予定を解除しました"],
    unpay: ["精算完了を取り消しますか？", "誤って精算完了にした場合のみ使ってください。支払予定に戻り、操作は履歴に残ります。", "取り消す", "精算完了を取り消しました"],
    unapprove: ["承認を取り消しますか？", "承認待ちに戻ります。操作は履歴に残ります。", "取り消す", "承認を取り消しました"],
    withdraw: ["申請を取り下げますか？", "取り下げた申請は修正して再申請できます。", "取り下げる", "申請を取り下げました"],
  };
  if (simple[kind]) {
    const [t, b, ok, msg] = simple[kind];
    if (!await confirmDialog(t, b, { ok, danger: kind === "unpay" })) return;
    return run(() => transition(c, kind, {}), msg);
  }
  if (kind === "delete") {
    if (!await confirmDialog("下書きを削除しますか？", "一度も申請していない下書きのため、完全に削除されます。元に戻せません。", { ok: "削除する", danger: true })) return;
    try { await deleteDraft(c); toast("下書きを削除しました"); go("#/history"); } catch (e) { toast(errMsg(e), "error"); }
  }
}
/* 支払予定日の設定ダイアログ（1件・複数件共通） */
export async function scheduleDialog(claims) {
  const st = S.settings, t = today();
  const std = claims.map(c => D.standardPayDate(submittedDate(c) || t, st)).sort();
  const def = claims.length === 1 && claims[0].scheduledPayDate ? claims[0].scheduledPayDate : (std[std.length - 1] < t ? D.adjustToBusinessDay(D.addDays(t, 1), "after", st.companyHolidays) : std[std.length - 1]);
  const methods = new Set(claims.map(c => c.payMethod || S.users.get(c.owner)?.payoutMethod || "bank"));
  const method = claims.length > 1 ? "auto" : [...methods][0];
  const total = D.sumInt(claims, c => c.total);
  const r = await dialog({
    title: claims.length > 1 ? `${claims.length}件の支払予定日を設定` : "支払予定日を設定",
    body: `合計 <b class="amt">${D.yen(total)}</b>・${new Set(claims.map(c => c.owner)).size}人。規定の支払日（締め日・支払日の設定から計算）は <b>${fmtDate(std[std.length - 1], { wd: true })}</b> です。`,
    fields: `<div class="row"><div class="field"><label for="spd">支払予定日</label><input type="date" id="spd" name="payDate" value="${def}" min="${t}"><span class="err" id="spd-err"></span><span class="hint" id="spd-hint"></span></div>
      <div class="field"><label for="spm">精算方法</label><select id="spm" name="payMethod">${options(claims.length > 1 ? { auto: "従業員の登録どおり", ...D.PAYOUT_METHODS } : D.PAYOUT_METHODS, method)}</select>${methods.size > 1 ? `<span class="hint">従業員ごとに受取方法が異なります</span>` : ""}</div></div>
      <label class="check"><input type="checkbox" name="adhoc" id="sad"> 臨時精算として記録する（定期の支払日以外に支払う場合）</label>`,
    ok: "設定する",
    validate: d => {
      const e = $("#spd-err");
      if (!D.isDateStr(d.payDate)) { e.textContent = "日付を入力してください"; return true; }
      if (d.payDate < t) { e.textContent = "過去の日付は設定できません"; return true; }
      if (!D.isBusinessDay(d.payDate, st.companyHolidays)) { e.textContent = `${D.holidayName(d.payDate, st.companyHolidays) || "土日"}のため支払えません。営業日を選んでください`; return true; }
    },
  });
  if (!r) return null;
  return { payDate: r.payDate, payMethod: r.payMethod, adhoc: r.adhoc || !std.includes(r.payDate) };
}

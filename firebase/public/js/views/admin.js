/* 管理：従業員管理・事業部管理・お知らせ・システム設定 */
import { S, userName, deptName, role, updateUser, saveDepartment, saveSettings, saveAnnouncement, deleteAnnouncement, loadAllForBackup, loadReceiptRaw, saveBackupMeta, notify, errMsg, today } from "../store.js";
import { Zip } from "../zip.js";
import { linesCsvRows } from "./claims.js";
import * as D from "../domain.js";
import { esc, icon, money, fmtDate, fmtDateLong, fmtTs, fmtAgo, toMs, initials, avatar, stateBox, loadingBox, toast, dialog, confirmDialog, options, downloadText, th, sortRows, $, $$, refresh } from "./kit.js";
import { allClaims, sumTotal } from "./common.js";

/* ========== 従業員管理 ========== */
const ms = { q: "", status: "", dept: "", sort: { key: "status", dir: "asc" }, key: "" };
const STATUS_ORDER = { pending: 0, active: 1, disabled: 2 };
export const members = {
  title: () => "従業員管理",
  render(p) {
    const k = JSON.stringify(p); if (ms.key !== k) { ms.key = k; ms.status = p.status || ""; }
    if (!S.loaded.users) return `<section class="card">${loadingBox(6)}</section>`;
    const all = [...S.users.values()];
    const list = sortRows(all.filter(u => (!ms.status || u.status === ms.status) && (!ms.dept || (u.departmentId || "") === ms.dept)
      && (!ms.q || [u.name, u.email, u.title, u.employeeNo].join(" ").toLowerCase().includes(ms.q.toLowerCase()))), ms.sort.key, ms.sort.dir,
      { status: u => `${STATUS_ORDER[u.status]}${5 - (D.ROLES[u.role]?.rank || 0)}${u.name}`, name: u => u.name, dept: u => deptName(u.departmentId), role: u => 5 - (D.ROLES[u.role]?.rank || 0) });
    const ym = D.ymOf(today());
    const spend = new Map(); allClaims().filter(c => D.COUNTED.includes(c.status) && D.ymOf(c.lastDate) === ym).forEach(c => spend.set(c.owner, (spend.get(c.owner) || 0) + (c.total | 0)));
    const pending = all.filter(u => u.status === "pending");
    return `<div class="page-head"><div><h2>従業員管理</h2><p>所属事業部・役職・権限・承認担当者・アカウント状態を設定します。新しい従業員は会員登録後、ここで有効にします。</p></div></div>
      ${pending.length ? `<div class="alert warn">${icon("users")}<div class="grow"><b>${pending.length}人</b>が利用開始を待っています。本人確認のうえ、所属と権限を設定して「有効」にしてください。</div></div>` : ""}
      <section class="card"><div class="toolbar">
        <label class="search grow">${icon("search", "sm")}<input type="search" id="mq" value="${esc(ms.q)}" placeholder="氏名・メール・従業員番号" style="width:100%" aria-label="検索"></label>
        <select id="mst" aria-label="状態">${options(Object.fromEntries(Object.entries(D.ACCOUNT_STATUS).map(([k, v]) => [k, v.label])), ms.status, { empty: "すべての状態" })}</select>
        <select id="mdept" aria-label="事業部">${options(S.departments.map(d => [d.id, d.name]), ms.dept, { empty: "すべての事業部" })}</select></div>
        ${list.length ? `<div class="table-wrap"><table class="tbl"><thead><tr>${th("氏名", "name", ms.sort)}${th("所属事業部", "dept", ms.sort)}<th>役職</th>${th("権限", "role", ms.sort)}<th>承認担当者</th>${th("状態", "status", ms.sort)}<th class="r">今月の申請</th><th></th></tr></thead><tbody>
          ${list.map(u => `<tr class="click" data-edit="${esc(u.id)}"><td><div class="inline" style="flex-wrap:nowrap">${avatar(u)}<div class="cell-main"><b>${esc(u.name)}${u.id === S.uid ? `<span class="muted small">（あなた）</span>` : ""}</b><span>${esc(u.email)}${u.employeeNo ? `・No.${esc(u.employeeNo)}` : ""}</span></div></div></td>
            <td class="small">${u.departmentId ? esc(deptName(u.departmentId)) : `<span class="tag warn">未設定</span>`}</td><td class="small">${esc(u.title || "—")}</td>
            <td><span class="badge plain ${u.role === "owner" || u.role === "admin" ? "t-info" : u.role === "approver" ? "t-accent" : "t-neutral"}">${esc(D.ROLES[u.role]?.label || u.role)}</span></td>
            <td class="small">${u.approverId ? esc(userName(u.approverId)) : `<span class="muted">管理者</span>`}</td>
            <td><span class="badge ${u.status === "active" ? "t-success" : u.status === "pending" ? "t-warn" : "t-neutral"}">${esc(D.ACCOUNT_STATUS[u.status]?.label || u.status)}</span></td>
            <td class="r amt">${spend.get(u.id) ? D.yen(spend.get(u.id)) : "—"}</td><td class="r"><button class="btn sm" data-edit="${esc(u.id)}">${icon("pencil", "sm")}編集</button></td></tr>`).join("")}
        </tbody></table></div>` : stateBox({ icon: "users", title: "該当する従業員はいません" })}
        <div class="card-foot" style="justify-content:flex-start"><span class="muted small">新しい従業員には、このアプリのURLを伝えて会員登録してもらいます。登録すると一覧に「承認待ち」で表示されます。</span></div></section>`;
  },
  mount(root) {
    const q = $("#mq", root); let t; q.oninput = () => { clearTimeout(t); t = setTimeout(() => { ms.q = q.value; refresh(); }, 250); };
    $("#mst", root).onchange = e => { ms.status = e.target.value; refresh(); };
    $("#mdept", root).onchange = e => { ms.dept = e.target.value; refresh(); };
    $$("[data-sort]", root).forEach(b => b.onclick = () => { const k = b.dataset.sort; ms.sort = ms.sort.key === k ? { key: k, dir: ms.sort.dir === "asc" ? "desc" : "asc" } : { key: k, dir: "asc" }; refresh(); });
    $$("[data-edit]", root).forEach(el => el.onclick = e => { e.stopPropagation(); editMember(el.dataset.edit); });
  },
};
async function editMember(id) {
  const u = S.users.get(id); if (!u) return;
  const self = id === S.uid, isOwner = role() === "owner";
  const lockedOwner = u.role === "owner" && !isOwner;
  const roleOpts = Object.fromEntries(Object.entries(D.ROLES).filter(([k]) => isOwner || k !== "owner").map(([k, v]) => [k, v.label]));
  const approvers = [...S.users.values()].filter(x => x.id !== id && x.status === "active" && D.canApproveRole(x.role));
  const r = await dialog({
    title: `${u.name}さんの設定`, wide: true, ok: "保存する",
    body: `<span class="small">${esc(u.email)}・登録日 ${fmtDate(new Date(toMs(u.createdAt) || Date.now()), { year: true })}</span>${lockedOwner ? `<div class="alert info" style="margin-top:8px">${icon("lock")}<div class="grow">オーナーの設定はオーナーだけが変更できます。</div></div>` : ""}`,
    fields: `<div class="row"><div class="field"><label for="mn">氏名</label><input type="text" id="mn" name="name" value="${esc(u.name)}" maxlength="40" ${lockedOwner ? "disabled" : ""}></div>
      <div class="field"><label for="mno">従業員番号</label><input type="text" id="mno" name="employeeNo" value="${esc(u.employeeNo || "")}" maxlength="20" ${lockedOwner ? "disabled" : ""}></div></div>
      <div class="row"><div class="field"><label for="md">所属事業部</label><select id="md" name="departmentId" ${lockedOwner ? "disabled" : ""}>${options(S.departments.filter(d => d.active || d.id === u.departmentId).map(d => [d.id, d.name]), u.departmentId, { empty: "未設定" })}</select></div>
      <div class="field"><label for="mt">役職</label><input type="text" id="mt" name="title" value="${esc(u.title || "")}" maxlength="40" placeholder="例：課長" ${lockedOwner ? "disabled" : ""}></div></div>
      <div class="row"><div class="field"><label for="mr">権限</label><select id="mr" name="role" ${self || lockedOwner ? "disabled" : ""}>${options(roleOpts, u.role)}</select><span class="hint">${self ? "自分の権限は変更できません" : "一般従業員：自分の申請のみ／承認担当者：担当分の承認／管理者：全体の管理・支払"}</span></div>
      <div class="field"><label for="ma">承認担当者</label><select id="ma" name="approverId" ${lockedOwner ? "disabled" : ""}>${options(approvers.map(x => [x.id, `${x.name}（${D.ROLES[x.role].label}）`]), u.approverId, { empty: "指定しない（管理者が承認）" })}</select><span class="hint">この従業員の申請を最初に承認する人です</span></div></div>
      <div class="row"><div class="field"><label for="mp">精算の受取方法</label><select id="mp" name="payoutMethod" ${lockedOwner ? "disabled" : ""}>${options(D.PAYOUT_METHODS, u.payoutMethod || "bank")}</select></div>
      <div class="field"><label for="ms">アカウント状態</label><select id="ms" name="status" ${self || lockedOwner ? "disabled" : ""}>${options(Object.fromEntries(Object.entries(D.ACCOUNT_STATUS).map(([k, v]) => [k, v.label])), u.status)}</select><span class="hint">退職者は「無効」にします。申請の記録は残ります</span></div></div>
      ${u.avatar && !self && !lockedOwner ? `<div class="field"><label for="mav">プロフィール画像</label><div class="inline" style="flex-wrap:nowrap">${avatar(u, "lg")}<select id="mav" name="avatarDel">${options({ keep: "そのまま", del: "削除する（不適切な画像の場合）" }, "keep")}</select></div></div>` : ""}`,
    validate: d => { if (!lockedOwner && !d.name) { toast("氏名を入力してください", "error"); return true; } },
  });
  if (!r || lockedOwner) return;
  const patch = { name: r.name, employeeNo: r.employeeNo || null, departmentId: r.departmentId || null, title: r.title || null, approverId: r.approverId || null, payoutMethod: r.payoutMethod };
  if (!self) { patch.role = r.role; patch.status = r.status; }
  if (r.avatarDel === "del") patch.avatar = null;
  const changes = Object.entries(patch).filter(([k, v]) => (u[k] ?? null) !== (v ?? null)).map(([k]) => k);
  if (!changes.length) return;
  if (!self && patch.role !== u.role && D.isAdminRole(patch.role) && !await confirmDialog(`${u.name}さんを${D.ROLES[patch.role].label}にしますか？`, "全従業員の申請と会社全体の支出を閲覧し、承認・支払・設定ができるようになります。", { ok: "変更する" })) return;
  if (!self && patch.status === "disabled" && u.status !== "disabled" && !await confirmDialog(`${u.name}さんを無効にしますか？`, "ログインしてもアプリを使えなくなります。これまでの申請の記録は残ります。", { ok: "無効にする", danger: true })) return;
  try {
    await updateUser(id, patch, changes.join(","));
    if (u.status === "pending" && patch.status === "active") notify([id], { type: "activated", title: "アカウントが有効になりました", body: "経費の申請ができるようになりました。" });
    toast("従業員の設定を保存しました");
  } catch (e) { toast(errMsg(e), "error"); }
}

/* ========== 事業部管理 ========== */
export const departments = {
  title: () => "事業部管理",
  render() {
    if (!S.loaded.departments) return `<section class="card">${loadingBox(4)}</section>`;
    const ym = D.ymOf(today());
    const claims = allClaims().filter(c => D.COUNTED.includes(c.status));
    const users = [...S.users.values()].filter(u => u.status === "active");
    return `<div class="page-head"><div><h2>事業部管理</h2><p>事業部は申請時の費用負担先と、経費分析・仕訳CSVの「部門」に使います。使わなくなった事業部は無効にします（過去の記録は残ります）。</p></div>
      <div class="actions"><button class="btn primary" data-new>${icon("plus", "sm")}事業部を追加</button></div></div>
      <section class="card">${S.departments.length ? `<div class="table-wrap"><table class="tbl"><thead><tr><th>表示順</th><th>事業部名</th><th>コード</th><th class="r">所属人数</th><th class="r">今月の支出</th><th class="r">累計（読込範囲）</th><th>状態</th><th></th></tr></thead><tbody>
        ${S.departments.map(d => `<tr><td class="amt">${d.order ?? ""}</td><td><b style="font-weight:500">${esc(d.name)}</b></td><td class="mono">${esc(d.code || "")}</td>
          <td class="r amt">${users.filter(u => u.departmentId === d.id).length}</td>
          <td class="r"><a href="#/claims?dept=${encodeURIComponent(d.id)}&month=${ym}">${money(sumTotal(claims.filter(c => c.departmentId === d.id && D.ymOf(c.lastDate) === ym)))}</a></td>
          <td class="r">${money(sumTotal(claims.filter(c => c.departmentId === d.id)))}</td>
          <td>${d.active ? `<span class="badge t-success">有効</span>` : `<span class="badge t-neutral">無効</span>`}</td>
          <td class="r"><button class="btn sm" data-edit="${esc(d.id)}">${icon("pencil", "sm")}編集</button></td></tr>`).join("")}
      </tbody></table></div>` : stateBox({ icon: "building", title: "事業部がありません", body: "「事業部を追加」から登録してください。", action: `<button class="btn primary" data-seed>推奨の事業部を追加</button>` })}</section>`;
  },
  mount(root) {
    $$("[data-new]", root).forEach(b => b.onclick = () => editDept(null));
    $$("[data-edit]", root).forEach(b => b.onclick = () => editDept(b.dataset.edit));
    const s = $("[data-seed]", root); if (s) s.onclick = async () => { try { for (const [i, d] of D.DEFAULT_DEPARTMENTS.entries()) await saveDepartment(null, { ...d, active: true, order: i + 1 }); toast("事業部を追加しました"); } catch (e) { toast(errMsg(e), "error"); } };
  },
};
async function editDept(id) {
  const d = id ? S.deptMap.get(id) : { name: "", code: "", active: true, order: (S.departments.length + 1) };
  const r = await dialog({
    title: id ? "事業部を編集" : "事業部を追加", ok: "保存する",
    fields: `<div class="field"><label for="dn">事業部名<span class="req">必須</span></label><input type="text" id="dn" name="name" value="${esc(d.name)}" maxlength="60" placeholder="例：カーコーティング事業（VELTIS）"><span class="err" id="dn-err"></span></div>
      <div class="row"><div class="field"><label for="dc">コード</label><input type="text" id="dc" name="code" value="${esc(d.code || "")}" maxlength="20" placeholder="例：VELTIS"><span class="hint">会計ソフトの部門コードと合わせると便利です</span></div>
      <div class="field"><label for="do">表示順</label><input type="number" id="do" name="order" value="${d.order ?? 0}" min="0" step="1"></div></div>
      <label class="check"><input type="checkbox" name="active" ${d.active ? "checked" : ""}> 有効（申請時に選択できる）</label>`,
    validate: x => { if (!x.name) { $("#dn-err").textContent = "事業部名を入力してください"; return true; } if (S.departments.some(o => o.id !== id && o.name === x.name)) { $("#dn-err").textContent = "同じ名前の事業部があります"; return true; } },
  });
  if (!r) return;
  try { await saveDepartment(id, { name: r.name, code: r.code, active: r.active, order: Math.max(0, parseInt(r.order, 10) || 0) }); toast("事業部を保存しました"); } catch (e) { toast(errMsg(e), "error"); }
}

/* ========== お知らせ（管理者） ========== */
export const notices = {
  title: () => "お知らせ",
  render() {
    const unreadMine = S.notifications.filter(n => !n.read).length;
    return `<div class="page-head"><div><h2>お知らせ</h2><p>全従業員のホーム画面に表示するお知らせを掲示します（締め日の変更、規程の改定など）。</p></div>
      <div class="actions"><a class="btn" href="#/notifications">${icon("bell", "sm")}自分宛ての通知${unreadMine ? `（未読${unreadMine}）` : ""}</a><button class="btn primary" data-new>${icon("plus", "sm")}お知らせを作成</button></div></div>
      <section class="card">${S.announcements.length ? `<div class="list">${S.announcements.map(a => `<div class="list-item"><span class="li-icon">${icon("megaphone")}</span>
        <span class="li-main"><b>${a.level === "important" ? `<span class="tag danger">重要</span> ` : ""}${esc(a.title)}</b><span style="white-space:normal">${esc(a.body)}</span><span>${esc(a.createdByName || "")}・${fmtTs(a.createdAt)}</span></span>
        <span class="li-side"><span class="inline"><button class="btn sm" data-edit="${esc(a.id)}">編集</button><button class="btn sm danger" data-del="${esc(a.id)}">掲示を終了</button></span></span></div>`).join("")}</div>`
      : stateBox({ icon: "megaphone", title: "掲示中のお知らせはありません", body: "作成すると、全従業員のホーム画面と通知に表示されます。" })}</section>`;
  },
  mount(root) {
    $$("[data-new]", root).forEach(b => b.onclick = () => editNotice(null));
    $$("[data-edit]", root).forEach(b => b.onclick = () => editNotice(b.dataset.edit));
    $$("[data-del]", root).forEach(b => b.onclick = async () => { if (!await confirmDialog("掲示を終了しますか？", "ホーム画面に表示されなくなります。", { ok: "終了する", danger: true })) return; try { await deleteAnnouncement(b.dataset.del); toast("掲示を終了しました"); } catch (e) { toast(errMsg(e), "error"); } });
  },
};
async function editNotice(id) {
  const a = id ? S.announcements.find(x => x.id === id) : { title: "", body: "", level: "info" };
  const r = await dialog({
    title: id ? "お知らせを編集" : "お知らせを作成", ok: id ? "保存する" : "掲示する", wide: true,
    fields: `<div class="field"><label for="nt">タイトル<span class="req">必須</span></label><input type="text" id="nt" name="title" value="${esc(a.title)}" maxlength="100"><span class="err" id="nt-err"></span></div>
      <div class="field"><label for="nb">本文</label><textarea id="nb" name="body" maxlength="2000" rows="5">${esc(a.body)}</textarea></div>
      <div class="field"><label for="nl">重要度</label><select id="nl" name="level">${options({ info: "通常", important: "重要（強調して表示）" }, a.level)}</select></div>
      ${id ? "" : `<label class="check"><input type="checkbox" name="push" checked> 全従業員に通知も送る</label>`}`,
    validate: x => { if (!x.title) { $("#nt-err").textContent = "タイトルを入力してください"; return true; } },
  });
  if (!r) return;
  try {
    await saveAnnouncement(id, { ...a, ...r, active: true });
    if (!id && r.push) await notify([...S.users.values()].filter(u => u.status === "active").map(u => u.id), { type: "announcement", title: `お知らせ：${r.title}`, body: r.body.slice(0, 200) });
    toast(id ? "お知らせを保存しました" : "お知らせを掲示しました");
  } catch (e) { toast(errMsg(e), "error"); }
}

/* ========== システム設定 ========== */
let busy = false;
export const settings = {
  title: () => "システム設定",
  live: false,
  refresh() { const el = $("#view"); if (el && !el.querySelector("#setForm")) { el.innerHTML = this.render(); this.mount(el); } },
  render() {
    if (!S.loaded.settings) return `<section class="card">${loadingBox(6)}</section>`;
    const s = S.settings;
    const dayOpts = Object.fromEntries([...Array(28)].map((_, i) => [i + 1, `${i + 1}日`]).concat([[31, "月末"]]));
    return `<div class="page-head"><div><h2>システム設定</h2><p>締め日・支払日・経費カテゴリ・承認のルールを設定します。変更は監査ログに記録されます。</p></div></div>
    <form id="setForm" class="stack" novalidate>
      <section class="card"><div class="card-head"><h3>${icon("building")}会社情報</h3></div><div class="card-body form">
        <div class="field"><label for="sco">会社名</label><input type="text" id="sco" value="${esc(s.company)}" maxlength="60"></div></div></section>
      <section class="card"><div class="card-head"><h3>${icon("calendarClock")}締め日と精算日</h3></div><div class="card-body form">
        <div class="row r4">
          <div class="field"><label for="scl">申請の締め日</label><select id="scl">${options(dayOpts, s.closingDay)}</select></div>
          <div class="field"><label for="spm">支払月</label><select id="spm">${options({ 0: "当月", 1: "翌月", 2: "翌々月" }, s.payMonthOffset)}</select></div>
          <div class="field"><label for="spd">定期精算日</label><select id="spd">${options(dayOpts, s.payDay)}</select></div>
          <div class="field"><label for="shr">休日の場合</label><select id="shr">${options({ before: "前営業日に支払う", after: "翌営業日に支払う" }, s.holidayRule)}</select></div>
        </div>
        <div class="field"><label for="sch">会社独自の休日</label><textarea id="sch" rows="3" placeholder="2026-12-29&#10;2026-12-30">${esc(s.companyHolidays.join("\n"))}</textarea><span class="hint">1行に1日（YYYY-MM-DD）。土日・国民の祝日は自動で除外します</span></div>
        <div class="row"><div class="field"><label for="sdn">締め日の何日前から通知するか</label><input type="number" id="sdn" min="0" max="14" value="${s.deadlineNoticeDays}"></div>
          <div class="field"><label for="slp">長期未処理とみなす日数</label><input type="number" id="slp" min="1" max="60" value="${s.longPendingDays}"></div></div>
        <div id="preview"></div></div></section>
      <section class="card"><div class="card-head"><h3>${icon("lock")}会員登録</h3></div><div class="card-body form">
        <div class="field"><label for="sdom">会員登録できるメールアドレスのドメイン</label><input type="text" id="sdom" value="${esc(s.allowedDomains.join(", "))}" placeholder="例：aperta.co.jp"><span class="hint">会社のドメインを入れると、それ以外のメールアドレスでは登録できなくなります（複数はカンマ区切り）。空欄なら制限しません。登録後は管理者が有効にするまで利用できません</span><span class="err" id="sdom-err"></span></div></div></section>
      <section class="card"><div class="card-head"><h3>${icon("approve")}申請と承認のルール</h3></div><div class="card-body form">
        <div class="row"><div class="field"><label for="srm">領収書を必須にする金額</label><div class="input-affix"><span class="pre">¥</span><input type="number" id="srm" min="0" step="1" value="${s.receiptMin}"></div><span class="hint">この金額以上の明細は領収書が必要です（0で任意）。電車・バス・新幹線の交通費は除きます</span></div>
          <div class="field"><label for="scr">仕訳CSVの貸方勘定科目</label><input type="text" id="scr" value="${esc(s.creditAccount)}" maxlength="30"><span class="hint">例：未払金。補助科目には従業員名が入ります</span></div></div>
        <label class="check"><input type="checkbox" id="ssa" ${s.allowSelfApprove ? "checked" : ""}> 承認者が自分の申請を承認できるようにする（承認者が1人しかいない場合など。通常はオフ）</label></div></section>
      <section class="card"><div class="card-head"><h3>${icon("receipt")}経費カテゴリ</h3><span class="sub">申請フォームの選択肢と、仕訳の勘定科目の対応</span></div><div class="card-body form">
        <div class="field"><label for="scat">1行に「カテゴリ名,勘定科目」</label><textarea id="scat" rows="10" class="mono">${esc(s.categories.map(c => `${c.name},${c.account}`).join("\n"))}</textarea><span class="hint">名前を変えても過去の申請のカテゴリは変わりません。交通費申請は「旅費交通費」で計上します</span></div></div></section>
      <div class="inline"><button class="btn primary lg" type="submit" ${busy ? "disabled" : ""}>${icon("save", "sm")}設定を保存</button></div>
    </form>
    <section class="card"><div class="card-head"><h3>${icon("shield")}データの保全</h3></div><div class="card-body stack" style="gap:10px">
      <p style="margin:0">すべての期間の申請・明細・監査ログ・従業員・事業部・設定と、<b>領収書の画像・PDF</b>を1つの ZIP ファイルに保存します。領収書は保存時の SHA-256 と照合し、改変がないかを一覧に記録します。帳簿・証憑は原則7年間（欠損金のある年度は10年間）の保存が必要です。<b>月に1回</b>を目安に保存し、共有ドライブなどアプリとは別の場所に保管してください。</p>
      <div class="kv"><span>前回のバックアップ</span><b>${S.backupMeta?.at ? `${fmtTs(S.backupMeta.at)}（${esc(S.backupMeta.byName || "")}・申請${S.backupMeta.claims ?? "-"}件・領収書${S.backupMeta.receipts ?? "-"}件）` : "まだ保存していません"}</b></div>
      <div class="inline"><button class="btn primary" id="backup">${icon("download", "sm")}バックアップ（ZIP）を保存</button><span class="small muted" id="bkStatus" aria-live="polite"></span></div>
      <p class="hint" style="margin:0">電子帳簿保存法への対応状況は、税理士等の専門家と要件を確認してください。本アプリは訂正・削除の履歴（監査ログ）、取引日・金額・取引先での検索、領収書の改変不可の保存を備えていますが、それだけで要件を満たすとは限りません。</p></div></section>`;
  },
  mount(root) {
    const form = $("#setForm", root);
    const read = () => ({
      ...S.settings, company: $("#sco").value.trim(), closingDay: +$("#scl").value, payMonthOffset: +$("#spm").value, payDay: +$("#spd").value, holidayRule: $("#shr").value,
      companyHolidays: [...new Set($("#sch").value.split(/\s+/).map(x => x.trim()).filter(Boolean))],
      deadlineNoticeDays: Math.max(0, parseInt($("#sdn").value, 10) || 0), longPendingDays: Math.max(1, parseInt($("#slp").value, 10) || 1),
      allowedDomains: D.parseDomains($("#sdom").value) || S.settings.allowedDomains,
      receiptMin: Math.max(0, parseInt($("#srm").value, 10) || 0), creditAccount: $("#scr").value.trim() || "未払金", allowSelfApprove: $("#ssa").checked,
      categories: $("#scat").value.split("\n").map(l => l.trim()).filter(Boolean).map(l => { const [n, a] = l.split(/[,，、]/).map(x => x.trim()); return { name: n.slice(0, 40), account: (a || n).slice(0, 40) }; }),
    });
    const preview = () => {
      const s = read(); const t = today();
      const bad = s.companyHolidays.filter(x => !D.isDateStr(x));
      let html = `<div class="alert info">${icon("info")}<div class="grow"><b>今後の精算日</b>：`;
      let d = t; const out = [];
      for (let i = 0; i < 4; i++) { const close = D.closingDateFor(d, s); const pay = D.payDateForClosing(close, s); out.push(`${fmtDate(close)}締め → <b>${fmtDate(pay, { wd: true })}</b>${D.holidayName(pay, s.companyHolidays) ? "" : ""}`); d = D.addDays(close, 1); }
      html += out.join("　／　") + `</div></div>`;
      if (bad.length) html += `<div class="alert danger">${icon("alertCircle")}<div class="grow">日付の形式が正しくありません：${esc(bad.join("、"))}</div></div>`;
      $("#preview").innerHTML = html;
    };
    form.addEventListener("input", preview); form.addEventListener("change", preview); preview();
    form.onsubmit = async e => {
      e.preventDefault();
      const s = read();
      if (s.companyHolidays.some(x => !D.isDateStr(x))) return toast("会社独自の休日の日付を確認してください", "error");
      if (!s.categories.length) return toast("経費カテゴリを1つ以上入力してください", "error");
      const doms = D.parseDomains($("#sdom").value);
      if (!doms) { $("#sdom-err").textContent = "ドメインの形式が正しくありません（例：aperta.co.jp）"; return toast("会員登録のドメインを確認してください", "error"); }
      $("#sdom-err").textContent = "";
      const myDom = (S.me?.email || "").split("@")[1]?.toLowerCase();
      if (doms.length && myDom && !doms.includes(myDom) && !await confirmDialog("あなたのメールアドレスのドメインが含まれていません", `今後、@${myDom} のアドレスでは新しく会員登録できなくなります。このまま保存しますか？`, { ok: "保存する" })) return;
      if (new Set(s.categories.map(c => c.name)).size !== s.categories.length) return toast("経費カテゴリ名が重複しています", "error");
      busy = true; const btn = form.querySelector("[type=submit]"); btn.disabled = true;
      try { await saveSettings(s); toast("設定を保存しました"); } catch (err) { toast(errMsg(err), "error"); } finally { busy = false; btn.disabled = false; }
    };
    $("#backup", root).onclick = e => runBackup(e.currentTarget);
  },
};

/* 全データ＋領収書の ZIP バックアップ */
async function runBackup(btn) {
  const status = msg => { const el = $("#bkStatus"); if (el) el.textContent = msg; };
  btn.disabled = true; btn.innerHTML = `<span class="spin"></span>作成中…`;
  try {
    status("すべての申請と履歴を読み込んでいます…");
    const data = await loadAllForBackup();
    const zip = new Zip();
    const iso = v => v && typeof v === "object" && typeof v.toMillis === "function" ? new Date(v.toMillis()).toISOString() : v;
    const users = [...S.users.values()].map(({ id, name, email, role, status, departmentId, title, approverId, employeeNo, payoutMethod }) => ({ id, name, email, role, status, departmentId, title, approverId, employeeNo, payoutMethod }));
    const json = JSON.stringify({ format: "aperta-expense-backup", version: 3, exportedAt: new Date().toISOString(), company: S.settings.company, settings: S.settings, departments: S.departments, users, ...data }, (k, v) => iso(v), 1);
    await zip.add("data.json", json);
    const claims = data.claims.sort((a, b) => (a.firstDate || "").localeCompare(b.firstDate || ""));
    await zip.add("申請明細一覧.csv", D.csvJoin(linesCsvRows(claims.filter(c => c.status !== "draft"))));
    const auditRows = [["日時", "申請番号", "操作", "操作者", "変更後の状態", "金額", "コメント", "変更内容"]];
    const noOf = new Map(claims.map(c => [c.id, c.no]));
    data.audit.sort((a, b) => (a.at?.toMillis?.() || 0) - (b.at?.toMillis?.() || 0)).forEach(a => auditRows.push([fmtTs(a.at), noOf.get(a.claimId) || (a.claimId ? a.claimId : "（管理操作）"), D.ACTION_LABEL[a.action] || a.action, a.actorName || userName(a.actor), D.STATUS[a.to]?.label || "", a.amount || "", a.comment || "", (a.changes || []).map(x => `${x.f}:${x.o}→${x.n}`).join(" / ")]));
    await zip.add("監査ログ.csv", D.csvJoin(auditRows));
    // 領収書
    const refs = [];
    claims.forEach(c => (c.lines || []).forEach((l, i) => { if (l.receiptId) refs.push({ c, l, i }); }));
    const rcRows = [["申請番号", "申請者", "状態", "明細", "利用日", "支払先・区間", "金額", "元のファイル名", "ZIP内のファイル", "保存時のSHA-256", "照合結果", "ファイルID"]];
    let ok = 0, ng = 0, miss = 0;
    const seen = new Set();
    for (const [n, { c, l, i }] of refs.entries()) {
      status(`領収書を取り込んでいます… ${n + 1} / ${refs.length}`);
      const who = c.kind === "transport" ? `${l.from}→${l.to}` : l.payee;
      let r = null; try { r = await loadReceiptRaw(l.receiptId); } catch (e) { }
      if (!r) { miss++; rcRows.push([c.no, userName(c.owner), D.STATUS[c.status]?.label, i + 1, l.date, who, l.amount, l.receiptName || "", "", "", "取得できませんでした", l.receiptId]); continue; }
      const ext = r.type === "application/pdf" ? "pdf" : r.type === "image/png" ? "png" : r.type === "image/webp" ? "webp" : "jpg";
      const path = `領収書/${(l.date || "日付なし")}_${safe(who) || "支払先なし"}_${c.no}_${i + 1}.${ext}`;
      if (!seen.has(path)) { await zip.add(path, r.bytes); seen.add(path); }
      const match = r.sha256 === r.actual;
      match ? ok++ : ng++;
      rcRows.push([c.no, userName(c.owner), D.STATUS[c.status]?.label, i + 1, l.date, who, l.amount, r.name, path, r.sha256, match ? "一致（改変なし）" : "不一致", l.receiptId]);
    }
    await zip.add("領収書一覧.csv", D.csvJoin(rcRows));
    await zip.add("はじめにお読みください.txt", [
      `${S.settings.company} 経費精算 バックアップ`, `作成日時：${fmtTs(Date.now())}　作成者：${S.me?.name || ""}`,
      `申請：${claims.length}件　監査ログ：${data.audit.length}件　領収書：${refs.length}件（照合一致 ${ok}件・不一致 ${ng}件・取得不可 ${miss}件）`, "",
      "■ ファイルの内容", "data.json … すべての申請・明細・承認と支払の記録・監査ログ・従業員・事業部・設定（復元・監査用の元データ）",
      "申請明細一覧.csv … 下書きを除く全申請の明細（Excel で開けます）", "監査ログ.csv … 申請・承認・支払・設定変更の操作履歴",
      "領収書一覧.csv … 領収書と申請の対応表。保存時の SHA-256 と照合した結果つき", "領収書/ … 領収書ファイル（利用日_支払先_申請番号_明細番号）", "",
      "■ 保存について", "帳簿・証憑は原則7年間（欠損金のある年度は10年間）の保存が必要です。", "このZIPは社内の共有ドライブなど、アプリとは別の場所に保管してください。",
    ].join("\r\n"));
    status("ZIP ファイルを作成しています…");
    const blob = zip.toBlob();
    downloadText(`経費精算_バックアップ_${today()}.zip`, blob);
    try { await saveBackupMeta({ claims: claims.length, audit: data.audit.length, receipts: refs.length - miss }); } catch (e) { }
    status(ng || miss ? `保存しました。領収書の不一致 ${ng}件・取得不可 ${miss}件は一覧に記録しています。` : `保存しました（${Math.ceil(blob.size / 1024 / 1024)}MB）`);
    toast(`バックアップを保存しました（申請${claims.length}件・領収書${refs.length - miss}件）`);
  } catch (err) { console.error(err); status(""); toast(errMsg(err), "error"); }
  finally { btn.disabled = false; btn.innerHTML = `${icon("download", "sm")}バックアップ（ZIP）を保存`; }
}
const safe = s => String(s || "").replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_").slice(0, 40);
export { fmtDateLong, fmtAgo };

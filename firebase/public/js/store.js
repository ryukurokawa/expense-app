/* データ層：Firebase への接続、権限に応じた購読、書き込み（監査ログ付き） */
import * as D from "./domain.js";

const SDK = "https://www.gstatic.com/firebasejs/10.14.1/";
export const S = {
  fb: null, auth: null, db: null,
  authUser: null, uid: null, me: null,
  settings: D.normalizeSettings({}), settingsExists: null,
  departments: [], deptMap: new Map(), users: new Map(),
  claims: new Map(), notifications: [], announcements: [], backupMeta: null,
  loaded: { claims: false, users: false, departments: false, settings: false },
  error: null,
};
const listeners = new Set();
let emitQueued = false;
export function onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }
export function emit() {
  if (emitQueued) return;
  emitQueued = true;
  requestAnimationFrame(() => { emitQueued = false; listeners.forEach(f => { try { f(); } catch (e) { console.error(e); } }); });
}

/* ---------- 権限ヘルパー（画面の表示制御用。実際の制御はサーバー側ルール） ---------- */
export const role = () => S.me?.role || "employee";
export const isAdmin = () => S.me?.status === "active" && D.isAdminRole(role());
export const canApprove = () => S.me?.status === "active" && D.canApproveRole(role());
export const actor = () => ({ uid: S.uid, role: role(), status: S.me?.status });
export const userName = id => (id && S.users.get(id)?.name) || (id === S.uid ? S.me?.name : "") || (id && [...S.claims.values()].find(c => c.owner === id)?.ownerName) || "—";
/* 画像つきの表示に使う利用者情報（読めない相手は氏名だけ） */
export const userOf = id => (id && id === S.uid && S.me ? { ...S.users.get(id), ...S.me } : S.users.get(id)) || { name: userName(id) };
export const deptName = id => (id && S.deptMap.get(id)?.name) || "未設定";
export const today = () => D.ymd(new Date());

/* ---------- 接続 ---------- */
export async function connect() {
  const cfg = window.FIREBASE_CONFIG;
  if (!cfg || !cfg.projectId) throw Object.assign(new Error("config"), { code: "config" });
  const [app, auth, fs] = await Promise.all([import(SDK + "firebase-app.js"), import(SDK + "firebase-auth.js"), import(SDK + "firebase-firestore.js")]);
  const fb = S.fb = { ...app, ...auth, ...fs };
  const a = fb.initializeApp(cfg);
  S.auth = fb.getAuth(a); S.auth.languageCode = "ja";
  S.db = fb.getFirestore(a);
  if (cfg.useEmulator) {
    fb.connectAuthEmulator(S.auth, cfg.authEmulator || "http://127.0.0.1:9099", { disableWarnings: true });
    fb.connectFirestoreEmulator(S.db, "127.0.0.1", cfg.firestorePort || 8080);
  }
  return fb;
}
const ts = () => S.fb.serverTimestamp();
const ref = (...p) => S.fb.doc(S.db, ...p);
const col = name => S.fb.collection(S.db, name);

/* ---------- 会員 ---------- */
export async function ensureUserDoc(u, pendingName) {
  const { getDoc, writeBatch } = S.fb;
  const r = ref("users", u.uid);
  if ((await getDoc(r)).exists()) return;
  const name = (pendingName || u.displayName || (u.email || "").split("@")[0] || "名前未設定").slice(0, 40);
  const base = { email: u.email, name, departmentId: null, title: null, approverId: null, payoutMethod: "bank", employeeNo: null, createdAt: ts(), updatedAt: ts() };
  let first = false;
  try { first = !(await getDoc(ref("meta", "owner"))).exists(); } catch (e) { }
  if (first) {
    try {
      const b = writeBatch(S.db);
      b.set(r, { ...base, role: "owner", status: "active" });
      b.set(ref("meta", "owner"), { uid: u.uid, at: Date.now() });
      await b.commit();
      return;
    } catch (e) { /* 先にオーナーが登録された場合は通常の登録 */ }
  }
  await S.fb.setDoc(r, { ...base, role: "employee", status: "pending" });
}

/* ---------- 購読 ---------- */
let unsubs = [];
const pools = {};
function stopAll() { unsubs.forEach(f => { try { f(); } catch (e) { } }); unsubs = []; for (const k in pools) delete pools[k]; }
export function resetState() {
  stopAll();
  Object.assign(S, { me: null, settings: D.normalizeSettings({}), settingsExists: null, departments: [], deptMap: new Map(), users: new Map(), claims: new Map(), notifications: [], announcements: [], error: null });
  S.loaded = { claims: false, users: false, departments: false, settings: false };
}
function snapErr(e) { console.error(e); S.error = e?.code === "permission-denied" ? "データを読み込む権限がありません。アカウントの状態を管理者に確認してください。" : "データを読み込めませんでした。通信状況を確認してください。"; emit(); }
function mergeClaims() {
  const m = new Map();
  for (const k of ["recent", "open", "assigned", "own"]) if (pools[k]) for (const [id, c] of pools[k]) m.set(id, c);
  S.claims = m;
}
function claimPool(name, q, expect) {
  let first = true;
  unsubs.push(S.fb.onSnapshot(q, snap => {
    const m = new Map();
    snap.docs.forEach(d => m.set(d.id, { id: d.id, ...d.data({ serverTimestamps: "estimate" }) }));
    pools[name] = m; mergeClaims();
    if (first) { first = false; expect.delete(name); if (!expect.size) S.loaded.claims = true; }
    emit();
  }, snapErr));
}
/* 会員情報（本人）を購読し、状態に応じてデータの購読を開始する */
export function watchMe(uid, onRoleChange) {
  const { onSnapshot } = S.fb;
  let prevKey = "";
  const u = onSnapshot(ref("users", uid), s => {
    S.me = s.exists() ? { id: uid, ...s.data() } : null;
    const key = S.me ? `${S.me.role}|${S.me.status}|${S.me.approverId}` : "none";
    if (key !== prevKey) { prevKey = key; onRoleChange(S.me); }
    emit();
  }, e => { snapErr(e); onRoleChange(null); });
  return u;
}
export function startData() {
  stopAll();
  if (!S.me || S.me.status !== "active") return;
  const { onSnapshot, query, where } = S.fb;
  unsubs.push(onSnapshot(ref("settings", "main"), s => {
    S.settingsExists = s.exists(); S.settings = D.normalizeSettings(s.exists() ? s.data() : {}); S.loaded.settings = true; emit();
    if (!s.exists() && role() === "owner") seedCompany().catch(e => console.error(e));
  }, snapErr));
  unsubs.push(onSnapshot(col("departments"), s => {
    S.departments = s.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || String(a.name).localeCompare(b.name, "ja"));
    S.deptMap = new Map(S.departments.map(d => [d.id, d])); S.loaded.departments = true; emit();
  }, snapErr));
  // 管理者は全員、それ以外は「管理者・承認者」と「自分が承認担当の従業員」だけを読み込む（ルールと同じ範囲）
  const userPools = {};
  const mergeUsers = (k, s) => { userPools[k] = s.docs.map(d => ({ id: d.id, ...d.data() })); S.users = new Map(Object.values(userPools).flat().map(u => [u.id, u])); if (S.me) S.users.set(S.uid, { ...S.users.get(S.uid), ...S.me, id: S.uid }); S.loaded.users = true; emit(); };
  if (D.isAdminRole(role())) unsubs.push(onSnapshot(col("users"), s => mergeUsers("all", s), snapErr));
  else {
    unsubs.push(onSnapshot(query(col("users"), where("role", "in", ["owner", "admin", "approver"])), s => mergeUsers("staff", s), snapErr));
    if (role() === "approver") unsubs.push(onSnapshot(query(col("users"), where("approverId", "==", S.uid)), s => mergeUsers("team", s), snapErr));
  }
  unsubs.push(onSnapshot(query(col("announcements"), where("active", "==", true)), s => {
    S.announcements = s.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => toMs(b.createdAt) - toMs(a.createdAt)); emit();
  }, () => { }));
  unsubs.push(onSnapshot(query(col("notifications"), where("to", "==", S.uid)), s => {
    S.notifications = s.docs.map(d => ({ id: d.id, ...d.data({ serverTimestamps: "estimate" }) })).sort((a, b) => toMs(b.createdAt) - toMs(a.createdAt)); emit();
  }, () => { }));
  if (D.isAdminRole(role())) unsubs.push(onSnapshot(ref("meta", "backup"), s => { S.backupMeta = s.exists() ? s.data() : null; emit(); }, () => { }));
  const expect = new Set(["own"]);
  const r = role();
  if (D.isAdminRole(r)) { expect.add("open"); expect.add("recent"); }
  else if (r === "approver") expect.add("assigned");
  claimPool("own", query(col("claims"), where("owner", "==", S.uid)), expect);
  if (D.isAdminRole(r)) {
    // 未完了の申請はいつのものでもすべて、完了済みは直近13か月分を読み込む
    claimPool("open", query(col("claims"), where("status", "in", ["submitted", "approved", "scheduled"])), expect);
    const since = D.addMonths(D.ymOf(today()), -12) + "-01";
    claimPool("recent", query(col("claims"), where("lastDate", ">=", since)), expect);
  } else if (r === "approver") {
    claimPool("assigned", query(col("claims"), where("approverId", "==", S.uid)), expect);
  }
  checkDeadlineNotice().catch(() => { });
}
const toMs = t => !t ? 0 : typeof t === "number" ? t : t.toMillis ? t.toMillis() : 0;

/* オーナーの初回ログイン時：会社設定と事業部の初期値を作る */
async function seedCompany() {
  const { writeBatch } = S.fb;
  const b = writeBatch(S.db);
  b.set(ref("settings", "main"), settingsPayload(D.DEFAULT_SETTINGS));
  D.DEFAULT_DEPARTMENTS.forEach((d, i) => b.set(ref("departments", d.code.toLowerCase()), { name: d.name, code: d.code, active: true, order: i + 1, updatedAt: ts(), updatedBy: S.uid }));
  await b.commit();
}
export function settingsPayload(s) {
  return {
    company: String(s.company || "").slice(0, 60), categories: s.categories, receiptMin: s.receiptMin | 0, allowSelfApprove: !!s.allowSelfApprove,
    creditAccount: String(s.creditAccount || "未払金").slice(0, 30), closingDay: s.closingDay | 0, payMonthOffset: s.payMonthOffset | 0, payDay: s.payDay | 0,
    holidayRule: s.holidayRule === "after" ? "after" : "before", companyHolidays: s.companyHolidays || [], longPendingDays: Math.max(1, s.longPendingDays | 0),
    deadlineNoticeDays: Math.max(0, s.deadlineNoticeDays | 0), allowedDomains: (s.allowedDomains || []).slice(0, 20),
  };
}

/* ---------- 書き込みの共通処理 ---------- */
export function errMsg(e) {
  const c = e?.code;
  if (c === "permission-denied") return "この操作は許可されていません。権限がないか、ほかの人が先に更新した可能性があります。画面の最新の状態を確認してください。";
  if (c === "unavailable" || c === "deadline-exceeded") return "サーバーに接続できません。通信状況を確認して、もう一度お試しください。";
  if (c === "resource-exhausted") return "利用上限に達しました。管理者に連絡してください。";
  if (c === "unauthenticated") return "ログインの有効期限が切れました。ログインし直してください。";
  if (c === "too_large") return "ファイルが大きすぎます。";
  if (c === "bad_file") return "画像（JPEG・PNG・WebP・HEIC）またはPDFを選んでください。";
  if (c === "decode") return "画像を読み込めませんでした。iPhoneの場合はカメラ設定を「互換性優先」にするか、撮り直してください。";
  return e?.message && !c ? e.message : "保存できませんでした。もう一度お試しください。";
}
function auditDoc(claim, rev, action, to, { comment = "", changes = [] } = {}) {
  return {
    claimId: claim.id, rev, owner: claim.owner, approverId: claim.approverId ?? null, actor: S.uid, actorName: S.me?.name || "",
    action, from: claim._prevStatus ?? null, to, comment: comment || "", changes, amount: claim.total | 0, at: ts(),
  };
}
export const newClaimId = () => S.fb.doc(col("claims")).id;

/* 申請の保存（作成・下書き保存・申請・再申請） */
export async function saveClaim(draft, prev, submit) {
  const { writeBatch } = S.fb;
  const lines = draft.lines.map(cleanLine);
  const content = {
    kind: draft.kind, transportType: draft.kind === "transport" ? draft.transportType : null, departmentId: draft.departmentId || null,
    title: (draft.title || "").slice(0, 100), lines, total: D.sumInt(lines, l => l.amount), lineCount: lines.length,
    ...D.claimDates(lines), desiredPayDate: draft.desiredPayDate || null, note: (draft.note || "").slice(0, 1000), ownerName: S.me.name,
  };
  const b = writeBatch(S.db);
  const r = ref("claims", draft.id);
  let rev, status, action, data;
  if (!prev) {
    rev = 1; status = submit ? "submitted" : "draft"; action = submit ? "submit" : "create";
    data = { schema: 2, no: D.claimNo(), owner: S.uid, ...content, status, approverId: submit ? (S.me.approverId || null) : null, submittedAt: submit ? ts() : null, rev, createdAt: ts(), updatedAt: ts(), updatedBy: S.uid };
    b.set(r, data);
  } else {
    rev = (prev.rev | 0) + 1;
    status = submit ? "submitted" : prev.status;
    action = submit ? (prev.submittedAt ? "resubmit" : "submit") : (prev.submittedAt ? "edit" : "save");
    data = { ...content, status, rev, updatedAt: ts(), updatedBy: S.uid };
    if (submit) { data.approverId = S.me.approverId || null; data.submittedAt = ts(); }
    b.update(r, data);
  }
  const claimAfter = { id: draft.id, owner: S.uid, approverId: data.approverId ?? prev?.approverId ?? null, total: content.total, _prevStatus: prev?.status ?? null };
  const changes = prev && prev.submittedAt ? D.diffClaim(prev, { ...prev, ...content }) : [];
  b.set(ref("audit", `${draft.id}_${rev}`), auditDoc(claimAfter, rev, action, status, { changes }));
  await b.commit();
  if (submit) {
    const to = data.approverId ? [data.approverId] : adminIds();
    notify(to, { type: "submitted", claimId: draft.id, title: `${S.me.name}さんから${draft.kind === "transport" ? "交通費" : "経費"}の申請（${D.yen(content.total)}）`, body: content.title || firstPurpose(lines) });
  }
  return { id: draft.id, rev, status };
}
function cleanLine(l) {
  const o = {};
  for (const [k, v] of Object.entries(l)) if (v !== undefined && !k.startsWith("_")) o[k] = typeof v === "string" ? v.trim().slice(0, 500) : v;
  return o;
}
const firstPurpose = lines => (lines[0]?.purpose || "") + (lines.length > 1 ? ` ほか${lines.length - 1}件` : "");
export const adminIds = () => [...S.users.values()].filter(u => u.status === "active" && D.isAdminRole(u.role) && u.id !== S.uid).map(u => u.id).slice(0, 10);

/* 状態遷移（承認・差し戻し・却下・取り下げ・支払予定・精算など） */
const NOTICE = {
  approve: { type: "approved", title: c => `申請が承認されました（${D.yen(c.total)}）` },
  return: { type: "returned", title: c => `申請が差し戻されました（${D.yen(c.total)}）` },
  reject: { type: "rejected", title: c => `申請が却下されました（${D.yen(c.total)}）` },
  schedule: { type: "scheduled", title: (c, p) => `精算予定日が決まりました：${p.scheduledPayDate.replace(/-/g, "/")}（${D.yen(c.total)}）` },
  pay: { type: "paid", title: c => `精算が完了しました（${D.yen(c.total)}）` },
};
export async function transition(claim, action, opts = {}) {
  if (!D.canTransition(action, claim, actor(), S.settings)) throw Object.assign(new Error("この操作はできません"), { code: "permission-denied" });
  const { writeBatch } = S.fb;
  const t = D.TRANSITIONS[action];
  const rev = (claim.rev | 0) + 1;
  const comment = (opts.comment || "").slice(0, 1000);
  let patch = { status: t.to, rev, updatedAt: ts(), updatedBy: S.uid };
  if (action === "approve") Object.assign(patch, { decidedAt: ts(), decidedBy: S.uid, decisionComment: comment, approvedAt: ts(), approvedBy: S.uid });
  if (action === "return" || action === "reject") {
    if (!comment) throw new Error("理由を入力してください");
    Object.assign(patch, { decidedAt: ts(), decidedBy: S.uid, decisionComment: comment });
  }
  if (action === "unapprove") Object.assign(patch, { approvedAt: null, approvedBy: null, decidedAt: null, decidedBy: null, decisionComment: comment });
  if (action === "schedule") {
    if (!D.isDateStr(opts.payDate)) throw new Error("支払予定日を入力してください");
    Object.assign(patch, { scheduledPayDate: opts.payDate, payMethod: opts.payMethod === "cash" ? "cash" : "bank", scheduledAt: ts(), scheduledBy: S.uid, adhoc: !!opts.adhoc });
  }
  if (action === "unschedule") Object.assign(patch, { scheduledPayDate: null, payMethod: null, scheduledAt: null, scheduledBy: null, adhoc: false });
  if (action === "pay") Object.assign(patch, { paidAt: ts(), paidBy: S.uid, payRef: (opts.payRef || "").slice(0, 100) || null });
  if (action === "unpay") Object.assign(patch, { paidAt: null, paidBy: null, payRef: null });
  const b = writeBatch(S.db);
  b.update(ref("claims", claim.id), patch);
  const auditAction = action === "schedule" && claim.status === "scheduled" ? "reschedule" : action;
  const changes = action === "schedule" ? [{ f: "支払予定日", o: claim.scheduledPayDate || "", n: opts.payDate }, { f: "支払方法", o: D.PAYOUT_METHODS[claim.payMethod] || "", n: D.PAYOUT_METHODS[patch.payMethod] }] : [];
  b.set(ref("audit", `${claim.id}_${rev}`), auditDoc({ ...claim, _prevStatus: claim.status }, rev, auditAction, t.to, { comment: comment || (opts.payRef ? "支払記録：" + opts.payRef : ""), changes }));
  await b.commit();
  const n = NOTICE[action];
  if (n && claim.owner !== S.uid) notify([claim.owner], { type: n.type, claimId: claim.id, title: n.title(claim, patch), body: comment });
  if (action === "withdraw" && claim.approverId) notify([claim.approverId], { type: "withdrawn", claimId: claim.id, title: `${S.me.name}さんが申請を取り下げました`, body: "" });
}
/* 複数件の一括処理：1件ずつ別の書き込みにする（ルールの読み取り上限と、1件の失敗が他に波及しないため） */
export async function bulkTransition(claims, action, opts = {}, onProgress) {
  let ok = 0; const failed = [];
  for (const c of claims) {
    try { await transition(c, action, typeof opts === "function" ? opts(c) : opts); ok++; }
    catch (e) { failed.push({ claim: c, error: e }); }
    onProgress && onProgress(ok + failed.length, claims.length);
  }
  return { ok, failed };
}
/* 申請へのコメント */
export async function loadComments(claimId) {
  const s = await S.fb.getDocs(S.fb.collection(S.db, "claims", claimId, "comments"));
  return s.docs.map(d => ({ id: d.id, ...d.data({ serverTimestamps: "estimate" }) })).sort((a, b) => toMs(a.at) - toMs(b.at));
}
/* コメントの追加：申請の件数（commentCount）を1つ進め、comments/c{件数} を同じ書き込みで作る。
 * ほかの人と同時に送った場合はルールで拒否されるので、最新の件数を読み直して1回だけやり直す */
export async function addComment(claim, body, line = null) {
  const { getDoc, writeBatch } = S.fb;
  for (let attempt = 0; attempt < 2; attempt++) {
    const cur = await getDoc(ref("claims", claim.id));
    const n = ((cur.exists() ? cur.data().commentCount : 0) | 0) + 1;
    const b = writeBatch(S.db);
    const c = { author: S.uid, authorName: (S.me?.name || "").slice(0, 40), body: body.slice(0, 1000), at: ts() };
    if (line) { c.lineId = line.id; c.lineLabel = line.label.slice(0, 80); }
    b.set(S.fb.doc(S.db, "claims", claim.id, "comments", "c" + n), c);
    b.update(ref("claims", claim.id), { commentCount: n, lastCommentAt: ts(), lastCommentBy: S.uid });
    try { await b.commit(); break; }
    catch (e) { if (attempt === 1 || e?.code !== "permission-denied") throw e; }
  }
  markCommentsSeen({ ...claim, lastCommentAt: Date.now() });
  const to = claim.owner === S.uid ? (claim.approverId ? [claim.approverId] : adminIds()) : [claim.owner];
  notify(to, { type: "comment", claimId: claim.id, title: `${S.me?.name || ""}さんがコメントしました（${claim.no}${line ? "・" + line.label : ""}）`, body: body.slice(0, 200) });
}
/* コメントの既読（この端末・利用者ごとの表示用。読んだ時刻を申請ごとに覚える） */
const seenKey = () => "aperta.commentSeen." + (S.uid || "");
function seenMap() { try { return JSON.parse(localStorage.getItem(seenKey()) || "{}"); } catch (e) { return {}; } }
export function markCommentsSeen(claim) {
  try { const m = seenMap(); m[claim.id] = Math.max(Date.now(), toMs(claim.lastCommentAt)); localStorage.setItem(seenKey(), JSON.stringify(m)); } catch (e) { }
}
export function hasNewComments(claim) {
  if (!claim.commentCount || !claim.lastCommentAt || claim.lastCommentBy === S.uid) return false;
  return toMs(claim.lastCommentAt) > (seenMap()[claim.id] || 0);
}
export async function deleteDraft(claim) { await S.fb.deleteDoc(ref("claims", claim.id)); }

/* 監査ログ（申請ごと） */
export async function loadAudit(claim) {
  const { getDocs, query, where } = S.fb;
  const cs = [where("claimId", "==", claim.id)];
  if (claim.owner === S.uid) cs.push(where("owner", "==", S.uid));
  else if (!isAdmin()) cs.push(where("approverId", "==", S.uid));
  const snap = await getDocs(query(col("audit"), ...cs));
  return snap.docs.map(d => d.data({ serverTimestamps: "estimate" })).sort((a, b) => (a.rev | 0) - (b.rev | 0));
}
export async function adminAudit(action, comment, changes = []) {
  try { await S.fb.addDoc(col("audit"), { claimId: null, owner: null, approverId: null, actor: S.uid, actorName: S.me?.name || "", action, from: null, to: null, comment: (comment || "").slice(0, 1000), changes, amount: 0, at: ts() }); } catch (e) { console.warn("audit", e); }
}

/* ---------- 通知 ---------- */
export async function notify(to, { type, claimId = null, title, body = "" }) {
  const list = [...new Set(to)].filter(x => x && x !== S.uid);
  if (!list.length) return;
  // ルールの読み取り上限（1回の書き込みで20文書）に収めるため、10件ずつに分けて書く
  for (let i = 0; i < list.length; i += 10) {
    try {
      const b = S.fb.writeBatch(S.db);
      list.slice(i, i + 10).forEach(t => b.set(S.fb.doc(col("notifications")), { to: t, from: S.uid, fromName: S.me?.name || "", type, claimId, title: title.slice(0, 120), body: (body || "").slice(0, 500), read: false, createdAt: ts() }));
      await b.commit();
    } catch (e) { console.warn("notify", e); }
  }
}
export async function markRead(ids) {
  if (!ids.length) return;
  const b = S.fb.writeBatch(S.db);
  ids.slice(0, 400).forEach(id => b.update(ref("notifications", id), { read: true, readAt: ts() }));
  await b.commit();
}
/* 締め日が近づいたら、本人宛てに1回だけ通知を作る */
async function checkDeadlineNotice() {
  const st = S.settings, t = today();
  const cyc = D.nextCycle(t, st);
  if (cyc.daysToClosing > (st.deadlineNoticeDays ?? 3)) return;
  const id = `deadline_${S.uid}_${cyc.closing}`;
  const r = ref("notifications", id);
  try { if ((await S.fb.getDoc(r)).exists()) return; } catch (e) { /* 存在しない文書は読めないため作成へ */ }
  await S.fb.setDoc(r, { to: S.uid, from: S.uid, fromName: "システム", type: "deadline", claimId: null, title: `申請の締め日が近づいています（${cyc.closing.replace(/-/g, "/")}締め）`, body: `締め日までに申請すると、${cyc.payDate.replace(/-/g, "/")}に精算される予定です。`, read: false, createdAt: ts() }).catch(() => { });
}

/* ---------- 領収書 ---------- */
const RECEIPT_MAX = 700 * 1024;
const rcCache = new Map();
async function sniff(file) {
  const b = new Uint8Array(await file.slice(0, 16).arrayBuffer());
  const hex = [...b].map(x => x.toString(16).padStart(2, "0")).join("");
  const ascii = String.fromCharCode(...b);
  if (hex.startsWith("ffd8ff")) return "image/jpeg";
  if (hex.startsWith("89504e47")) return "image/png";
  if (ascii.startsWith("RIFF") && ascii.slice(8, 12) === "WEBP") return "image/webp";
  if (ascii.startsWith("%PDF-")) return "application/pdf";
  if (ascii.slice(4, 8) === "ftyp" && /heic|heix|mif1|msf1|hevc/.test(ascii.slice(8, 12))) return "image/heic";
  return null;
}
async function toJpeg(file) {
  let bmp;
  try { bmp = await createImageBitmap(file, { imageOrientation: "from-image" }); }
  catch (e) {
    bmp = await new Promise((res, rej) => { const img = new Image(); const u = URL.createObjectURL(file); img.onload = () => { URL.revokeObjectURL(u); res(img); }; img.onerror = () => { URL.revokeObjectURL(u); rej(Object.assign(new Error("decode"), { code: "decode" })); }; img.src = u; });
  }
  let side = 2000, q = .82, blob = null;
  for (let i = 0; i < 10; i++) {
    const k = Math.min(1, side / Math.max(bmp.width, bmp.height));
    const c = document.createElement("canvas"); c.width = Math.max(1, Math.round(bmp.width * k)); c.height = Math.max(1, Math.round(bmp.height * k));
    const ctx = c.getContext("2d"); ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, c.width, c.height); ctx.drawImage(bmp, 0, 0, c.width, c.height);
    blob = await new Promise(r => c.toBlob(r, "image/jpeg", q));
    if (blob && blob.size <= RECEIPT_MAX * .9) break;
    if (q > .6) q -= .1; else side = Math.round(side * .8);
  }
  return blob;
}
async function sha256(blob) { const h = await crypto.subtle.digest("SHA-256", await blob.arrayBuffer()); return [...new Uint8Array(h)].map(x => x.toString(16).padStart(2, "0")).join(""); }
const b64 = blob => new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(String(fr.result).split(",")[1] || ""); fr.onerror = () => rej(fr.error); fr.readAsDataURL(blob); });
/* 領収書を検証・圧縮して保存。画像は再エンコードして位置情報などのメタデータも取り除く */
export async function uploadReceipt(file, claimId) {
  if (file.size > 30 * 1024 * 1024) throw Object.assign(new Error(), { code: "too_large" });
  const kind = await sniff(file);
  if (!kind) throw Object.assign(new Error(), { code: "bad_file" });
  let blob = file, type = kind, name = (file.name || "receipt").replace(/[\\/:*?"<>|]/g, "_").slice(0, 100);
  if (kind === "application/pdf") { if (file.size > RECEIPT_MAX) throw Object.assign(new Error("PDFは700KBまでです。写真で撮影して添付してください。"), { code: "" }); }
  else { blob = await toJpeg(file); type = "image/jpeg"; name = name.replace(/\.[^.]+$/, "") + ".jpg"; }
  if (!blob || blob.size > RECEIPT_MAX) throw Object.assign(new Error(), { code: "too_large" });
  const hash = await sha256(blob);
  let duplicate = false;
  try {
    const { getDocs, query, where, limit } = S.fb;
    const q = await getDocs(query(col("receipts"), where("owner", "==", S.uid), where("sha256", "==", hash), limit(1)));
    duplicate = !q.empty;
  } catch (e) { }
  const r = S.fb.doc(col("receipts"));
  await S.fb.setDoc(r, { owner: S.uid, claimId, type, name, size: blob.size, sha256: hash, data: await b64(blob), createdAt: ts() });
  rcCache.set(r.id, { url: URL.createObjectURL(blob), type, name });
  return { receiptId: r.id, receiptName: name, receiptType: type, duplicate };
}
export async function receiptUrl(id) {
  if (!id) return null;
  if (rcCache.has(id)) return rcCache.get(id);
  const s = await S.fb.getDoc(ref("receipts", id));
  if (!s.exists()) return null;
  const d = s.data();
  const bin = atob(d.data); const u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
  const v = { url: URL.createObjectURL(new Blob([u], { type: d.type })), type: d.type, name: d.name };
  rcCache.set(id, v);
  return v;
}

/* バックアップ用：領収書の元データ（保存時の SHA-256 と、今のデータから計算した値を返す） */
export async function loadReceiptRaw(id) {
  const s = await S.fb.getDoc(ref("receipts", id));
  if (!s.exists()) return null;
  const d = s.data();
  const bin = atob(d.data); const u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
  const h = await crypto.subtle.digest("SHA-256", u);
  const actual = [...new Uint8Array(h)].map(x => x.toString(16).padStart(2, "0")).join("");
  return { bytes: u, type: d.type, name: d.name, sha256: d.sha256, actual, owner: d.owner, createdAt: d.createdAt };
}
export async function saveBackupMeta(meta) { await S.fb.setDoc(ref("meta", "backup"), { ...meta, at: Date.now(), by: S.uid, byName: S.me?.name || "" }); }

/* ---------- 管理：会員・事業部・設定・お知らせ ---------- */
export async function updateUser(id, patch, note) {
  await S.fb.updateDoc(ref("users", id), { ...patch, updatedAt: ts(), updatedBy: S.uid });
  adminAudit("user.update", `${S.users.get(id)?.name || id}：${note || ""}`.slice(0, 1000));
}
/* プロフィール画像：中央を正方形に切り抜いて 160px の JPEG にする（位置情報などは残らない） */
export async function makeAvatar(file) {
  if (!file || !/^image\//.test(file.type)) throw Object.assign(new Error("type"), { code: "avatar/type" });
  if (file.size > 20 * 1024 * 1024) throw Object.assign(new Error("size"), { code: "avatar/size" });
  let bmp;
  try { bmp = await createImageBitmap(file, { imageOrientation: "from-image" }); }
  catch (e) { throw Object.assign(new Error("decode"), { code: "avatar/decode" }); }
  const side = Math.min(bmp.width, bmp.height), N = 160;
  const cv = document.createElement("canvas"); cv.width = cv.height = N;
  const g = cv.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, N, N);
  g.imageSmoothingQuality = "high";
  g.drawImage(bmp, (bmp.width - side) / 2, (bmp.height - side) / 2, side, side, 0, 0, N, N);
  for (const q of [0.85, 0.7, 0.55, 0.4]) { const url = cv.toDataURL("image/jpeg", q); if (url.length <= 40000) return url; }
  throw Object.assign(new Error("size"), { code: "avatar/size" });
}
export async function updateMyProfile(patch) { await S.fb.updateDoc(ref("users", S.uid), { ...patch, updatedAt: ts() }); }
export async function saveDepartment(id, d) {
  const r = id ? ref("departments", id) : S.fb.doc(col("departments"));
  await S.fb.setDoc(r, { name: d.name.slice(0, 60), code: (d.code || "").slice(0, 20) || null, active: !!d.active, order: d.order | 0, updatedAt: ts(), updatedBy: S.uid });
  adminAudit(id ? "department.update" : "department.create", d.name);
}
export async function saveSettings(s) {
  await S.fb.setDoc(ref("settings", "main"), settingsPayload(s));
  adminAudit("settings.update", "会社設定を変更");
}
export async function saveAnnouncement(id, a) {
  const r = id ? ref("announcements", id) : S.fb.doc(col("announcements"));
  await S.fb.setDoc(r, { title: a.title.slice(0, 100), body: (a.body || "").slice(0, 2000), level: a.level === "important" ? "important" : "info", active: a.active !== false, createdAt: a.createdAt || ts(), createdBy: S.uid, createdByName: S.me?.name || "" });
}
export async function deleteAnnouncement(id) { await S.fb.deleteDoc(ref("announcements", id)); }
/* バックアップ用：全申請と監査ログを読み込む（管理者） */
export async function loadAllForBackup() {
  const { getDocs } = S.fb;
  const [c, a] = await Promise.all([getDocs(col("claims")), getDocs(col("audit"))]);
  return { claims: c.docs.map(d => ({ id: d.id, ...d.data() })), audit: a.docs.map(d => ({ id: d.id, ...d.data() })) };
}

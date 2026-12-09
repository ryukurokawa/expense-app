/* Firestore ルールのテスト（エミュレータで実行：npm run test:rules） */
import { test, before, after, beforeEach } from "node:test";
import { readFileSync } from "node:fs";
import { initializeTestEnvironment, assertFails, assertSucceeds } from "@firebase/rules-unit-testing";
import { doc, getDoc, setDoc, updateDoc, deleteDoc, writeBatch, serverTimestamp, collection, getDocs, query, where } from "firebase/firestore";

let env;
const TS = () => serverTimestamp();
before(async () => {
  env = await initializeTestEnvironment({
    projectId: "demo-aperta-rules",
    firestore: { rules: readFileSync(new URL("../firestore.rules", import.meta.url), "utf8"), host: "127.0.0.1", port: 8080 },
  });
});
after(async () => { await env.cleanup(); });

const users = {
  own: { role: "owner", status: "active", name: "オーナー" },
  adm: { role: "admin", status: "active", name: "管理者" },
  apv: { role: "approver", status: "active", name: "承認者" },
  emp: { role: "employee", status: "active", name: "社員A", approverId: "apv", departmentId: "it" },
  emp2: { role: "employee", status: "active", name: "社員B", approverId: "apv", departmentId: "it" },
  pen: { role: "employee", status: "pending", name: "保留" },
  dis: { role: "employee", status: "disabled", name: "退職" },
};
beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async ctx => {
    const db = ctx.firestore();
    for (const [id, u] of Object.entries(users)) await setDoc(doc(db, "users", id), { email: id + "@x.jp", payoutMethod: "bank", ...u });
    await setDoc(doc(db, "departments", "it"), { name: "IT", code: "IT", active: true, order: 1 });
    await setDoc(doc(db, "settings", "main"), { allowSelfApprove: false });
  });
});
const db = u => env.authenticatedContext(u, { email: u + "@x.jp" }).firestore();
const line = (amount = 1000) => ({ id: "l1", date: "2026-11-01", amount, category: "会議費", payee: "A", purpose: "打合せ", payMethod: "cash", receiptId: null });
function claimData(owner, over = {}) {
  const lines = over.lines || [line()];
  return {
    schema: 2, no: "EX-2611-AAAAA", owner, ownerName: users[owner]?.name || "x", kind: "expense", transportType: null, departmentId: "it",
    title: "", lines, total: lines.reduce((a, l) => a + l.amount, 0), lineCount: lines.length, firstDate: "2026-11-01", lastDate: "2026-11-01",
    desiredPayDate: null, note: "", status: "draft", approverId: null, rev: 1, createdAt: TS(), updatedAt: TS(), updatedBy: owner, ...over,
  };
}
function audit(claimId, rev, owner, actor, to, approverId = null) {
  return { claimId, rev, owner, approverId, actor, actorName: "x", action: "t", from: null, to, comment: "", changes: [], amount: 0, at: TS() };
}
/* 申請の作成・更新は監査ログと同じバッチで書く */
async function writeClaim(u, id, data, { create = false, auditOver = {}, skipAudit = false } = {}) {
  const fs = db(u);
  const b = writeBatch(fs);
  if (create) b.set(doc(fs, "claims", id), data); else b.update(doc(fs, "claims", id), data);
  if (!skipAudit) {
    let cur; await env.withSecurityRulesDisabled(async ctx => { cur = (await getDoc(doc(ctx.firestore(), "claims", id))).data(); });
    const rev = data.rev;
    const owner = create ? data.owner : cur.owner;
    const approverId = "approverId" in data ? data.approverId : (cur ? cur.approverId : null);
    b.set(doc(fs, "audit", `${id}_${rev}`), { ...audit(id, rev, owner, u, data.status || cur.status, approverId), ...auditOver });
  }
  return b.commit();
}
async function seedClaim(id, data) {
  await env.withSecurityRulesDisabled(async ctx => setDoc(doc(ctx.firestore(), "claims", id), data));
}
const base = (owner, status, over = {}) => ({ ...claimData(owner), status, rev: 3, approverId: "apv", submittedAt: new Date(), createdAt: new Date(), updatedAt: new Date(), ...over });

/* ---------- 会員 ---------- */
test("最初の1人だけがオーナーとして登録できる", async () => {
  await env.withSecurityRulesDisabled(async ctx => { await deleteDoc(doc(ctx.firestore(), "users", "own")); });
  const fs = env.authenticatedContext("n1", { email: "n1@x.jp", email_verified: true }).firestore();
  const b = writeBatch(fs);
  b.set(doc(fs, "users", "n1"), { email: "n1@x.jp", name: "最初", role: "owner", status: "active", createdAt: TS(), updatedAt: TS() });
  b.set(doc(fs, "meta", "owner"), { uid: "n1", at: 1 });
  await assertSucceeds(b.commit());
  const fs2 = env.authenticatedContext("n2", { email: "n2@x.jp", email_verified: true }).firestore();
  const b2 = writeBatch(fs2);
  b2.set(doc(fs2, "users", "n2"), { email: "n2@x.jp", name: "二人目", role: "owner", status: "active", createdAt: TS(), updatedAt: TS() });
  await assertFails(b2.commit());
  await assertSucceeds(setDoc(doc(fs2, "users", "n2"), { email: "n2@x.jp", name: "二人目", role: "employee", status: "pending", createdAt: TS(), updatedAt: TS() }));
});
test("会員登録で管理者や有効状態を自称できない", async () => {
  const fs = env.authenticatedContext("n3", { email: "n3@x.jp", email_verified: true }).firestore();
  await assertFails(setDoc(doc(fs, "users", "n3"), { email: "n3@x.jp", name: "x", role: "admin", status: "active", createdAt: TS(), updatedAt: TS() }));
  await assertFails(setDoc(doc(fs, "users", "n3"), { email: "n3@x.jp", name: "x", role: "employee", status: "active", createdAt: TS(), updatedAt: TS() }));
  await assertFails(setDoc(doc(fs, "users", "n3"), { email: "other@x.jp", name: "x", role: "employee", status: "pending", createdAt: TS(), updatedAt: TS() }));
});
test("本人は氏名だけ変更でき、権限は変えられない", async () => {
  await assertSucceeds(updateDoc(doc(db("emp"), "users", "emp"), { name: "社員A改", updatedAt: TS() }));
  await assertFails(updateDoc(doc(db("emp"), "users", "emp"), { role: "admin", updatedAt: TS() }));
  await assertFails(updateDoc(doc(db("emp"), "users", "emp"), { approverId: "emp2", updatedAt: TS() }));
});
test("管理者は権限を変えられるが、オーナー化・自分の権限変更はできない", async () => {
  await assertSucceeds(updateDoc(doc(db("adm"), "users", "pen"), { status: "active", role: "approver", updatedAt: TS(), updatedBy: "adm" }));
  await assertFails(updateDoc(doc(db("adm"), "users", "emp"), { role: "owner", updatedAt: TS(), updatedBy: "adm" }));
  await assertFails(updateDoc(doc(db("adm"), "users", "own"), { status: "disabled", updatedAt: TS(), updatedBy: "adm" }));
  await assertFails(updateDoc(doc(db("adm"), "users", "adm"), { role: "owner", updatedAt: TS(), updatedBy: "adm" }));
  await assertFails(updateDoc(doc(db("apv"), "users", "emp"), { role: "admin", updatedAt: TS(), updatedBy: "apv" }));
  await assertSucceeds(updateDoc(doc(db("own"), "users", "adm"), { role: "owner", updatedAt: TS(), updatedBy: "own" }));
});
test("承認待ち・無効の会員は申請や設定を読めない", async () => {
  await assertFails(getDoc(doc(db("pen"), "settings", "main")));
  await assertFails(getDoc(doc(db("dis"), "departments", "it")));
  await assertSucceeds(getDoc(doc(db("emp"), "departments", "it")));
});

/* ---------- 申請の閲覧 ---------- */
test("一般従業員は他人の申請を読めない", async () => {
  await seedClaim("c1", base("emp", "submitted"));
  await assertSucceeds(getDoc(doc(db("emp"), "claims", "c1")));
  await assertFails(getDoc(doc(db("emp2"), "claims", "c1")));
  await assertSucceeds(getDoc(doc(db("apv"), "claims", "c1")));
  await assertSucceeds(getDoc(doc(db("adm"), "claims", "c1")));
  await assertFails(getDocs(collection(db("emp2"), "claims")));
  await assertSucceeds(getDocs(query(collection(db("emp2"), "claims"), where("owner", "==", "emp2"))));
  await assertSucceeds(getDocs(query(collection(db("apv"), "claims"), where("approverId", "==", "apv"))));
});
test("担当でない承認者は読めない", async () => {
  await seedClaim("c2", base("emp", "submitted", { approverId: "someone" }));
  await assertFails(getDoc(doc(db("apv"), "claims", "c2")));
});

/* ---------- 作成・申請 ---------- */
test("監査ログなしでは作成できない", async () => {
  await assertFails(writeClaim("emp", "n1", claimData("emp"), { create: true, skipAudit: true }));
  await assertSucceeds(writeClaim("emp", "n1", claimData("emp"), { create: true }));
});
test("他人名義では作成できない", async () => {
  await assertFails(writeClaim("emp", "n2", claimData("emp2"), { create: true }));
});
test("合計金額が明細の合計と一致しないと拒否", async () => {
  await assertFails(writeClaim("emp", "n3", { ...claimData("emp"), total: 1 }, { create: true }));
  await assertFails(writeClaim("emp", "n3", claimData("emp", { lines: [{ ...line(), amount: 10.5 }], total: 10.5 }), { create: true }));
  await assertFails(writeClaim("emp", "n3", claimData("emp", { lines: [line(-100)] }), { create: true }));
  await assertFails(writeClaim("emp", "n3", claimData("emp", { lines: [line(20000000)] }), { create: true }));
});
test("明細15件まで。合計も検証される", async () => {
  const lines = Array.from({ length: 15 }, (_, i) => ({ ...line(1000 + i), id: "l" + i }));
  await assertSucceeds(writeClaim("emp", "n4", claimData("emp", { lines }), { create: true }));
  const lines31 = Array.from({ length: 16 }, (_, i) => ({ ...line(), id: "l" + i }));
  await assertFails(writeClaim("emp", "n5", claimData("emp", { lines: lines31 }), { create: true }));
  const edited = lines.map(l => ({ ...l, amount: l.amount + 1 }));
  await assertSucceeds(writeClaim("emp", "n4", { lines: edited, total: edited.reduce((a, l) => a + l.amount, 0), status: "submitted", submittedAt: TS(), approverId: "apv", rev: 2, updatedAt: TS(), updatedBy: "emp" }));
});
test("申請時の承認担当者は会員情報どおりでなければならない", async () => {
  await assertSucceeds(writeClaim("emp", "n6", claimData("emp", { status: "submitted", submittedAt: TS(), approverId: "apv" }), { create: true }));
  await assertFails(writeClaim("emp", "n7", claimData("emp", { status: "submitted", submittedAt: TS(), approverId: "emp2" }), { create: true }));
  await assertFails(writeClaim("emp", "n8", claimData("emp", { status: "approved", approverId: "apv" }), { create: true }));
});
test("存在しない事業部では申請できない", async () => {
  await assertFails(writeClaim("emp", "n9", claimData("emp", { departmentId: "nope" }), { create: true }));
});

/* ---------- 承認 ---------- */
const decide = (u, status, extra = {}) => ({ status, rev: 4, updatedAt: TS(), updatedBy: u, decidedAt: TS(), decidedBy: u, decisionComment: "", ...extra });
test("担当承認者は承認できる。一般従業員はできない", async () => {
  await seedClaim("c3", base("emp", "submitted"));
  await assertFails(writeClaim("emp2", "c3", decide("emp2", "approved", { approvedAt: TS(), approvedBy: "emp2" })));
  await assertFails(writeClaim("emp", "c3", decide("emp", "approved", { approvedAt: TS(), approvedBy: "emp" })), "自分の申請を承認不可");
  await assertSucceeds(writeClaim("apv", "c3", decide("apv", "approved", { approvedAt: TS(), approvedBy: "apv" })));
});
test("差し戻し・却下は理由が必須", async () => {
  await seedClaim("c4", base("emp", "submitted"));
  await assertFails(writeClaim("apv", "c4", decide("apv", "returned")));
  await assertSucceeds(writeClaim("apv", "c4", decide("apv", "returned", { decisionComment: "領収書を添付してください" })));
});
test("承認者は申請内容（金額）を書き換えられない", async () => {
  await seedClaim("c5", base("emp", "submitted"));
  await assertFails(writeClaim("apv", "c5", decide("apv", "approved", { approvedAt: TS(), approvedBy: "apv", total: 1 })));
});
test("管理者でも自分の申請は承認できない（設定で許可しない限り）", async () => {
  await seedClaim("c6", base("adm", "submitted", { approverId: null }));
  await assertFails(writeClaim("adm", "c6", decide("adm", "approved", { approvedAt: TS(), approvedBy: "adm" })));
  await env.withSecurityRulesDisabled(async ctx => setDoc(doc(ctx.firestore(), "settings", "main"), { allowSelfApprove: true }));
  await assertSucceeds(writeClaim("adm", "c6", decide("adm", "approved", { approvedAt: TS(), approvedBy: "adm" })));
});
test("承認済みの申請は申請者が変更できない", async () => {
  await seedClaim("c7", base("emp", "approved"));
  await assertFails(writeClaim("emp", "c7", { lines: [line(99999)], total: 99999, rev: 4, updatedAt: TS(), updatedBy: "emp" }));
  await assertFails(writeClaim("emp", "c7", { status: "withdrawn", rev: 4, updatedAt: TS(), updatedBy: "emp" }));
});

/* ---------- 支払・精算 ---------- */
const sched = u => ({ status: "scheduled", rev: 4, updatedAt: TS(), updatedBy: u, scheduledPayDate: "2026-12-25", payMethod: "bank", scheduledAt: TS(), scheduledBy: u });
test("承認しただけでは精算済みにできない", async () => {
  await seedClaim("c8", base("emp", "approved"));
  await assertFails(writeClaim("adm", "c8", { status: "paid", rev: 4, updatedAt: TS(), updatedBy: "adm", paidAt: TS(), paidBy: "adm" }));
  await assertSucceeds(writeClaim("adm", "c8", sched("adm")));
});
test("承認担当者は支払予定を設定できない", async () => {
  await seedClaim("c9", base("emp", "approved"));
  await assertFails(writeClaim("apv", "c9", sched("apv")));
});
test("精算完了は一度だけ（二重精算の防止）", async () => {
  await seedClaim("c10", base("emp", "scheduled", { scheduledPayDate: "2026-12-25", payMethod: "bank" }));
  const pay = rev => ({ status: "paid", rev, updatedAt: TS(), updatedBy: "adm", paidAt: TS(), paidBy: "adm", payRef: "振込" });
  await assertSucceeds(writeClaim("adm", "c10", pay(4)));
  await assertFails(writeClaim("adm", "c10", pay(5)));
});
test("古い版（rev）からの更新は拒否される（同時更新の防止）", async () => {
  await seedClaim("c11", base("emp", "scheduled", { scheduledPayDate: "2026-12-25", payMethod: "bank" }));
  await assertFails(writeClaim("adm", "c11", { status: "paid", rev: 3, updatedAt: TS(), updatedBy: "adm", paidAt: TS(), paidBy: "adm" }));
});

/* ---------- 監査ログ・削除 ---------- */
test("監査ログは変更・削除できない", async () => {
  await seedClaim("c12", base("emp", "submitted"));
  await writeClaim("apv", "c12", decide("apv", "approved", { approvedAt: TS(), approvedBy: "apv" }));
  await assertFails(updateDoc(doc(db("adm"), "audit", "c12_4"), { comment: "改ざん" }));
  await assertFails(deleteDoc(doc(db("own"), "audit", "c12_4")));
  await assertSucceeds(getDoc(doc(db("emp"), "audit", "c12_4")));
  await assertFails(getDoc(doc(db("emp2"), "audit", "c12_4")));
});
test("申請済みの申請は削除できない。未申請の下書きだけ削除可", async () => {
  await seedClaim("c13", base("emp", "withdrawn"));
  await assertFails(deleteDoc(doc(db("emp"), "claims", "c13")));
  await seedClaim("c14", { ...claimData("emp"), createdAt: new Date(), updatedAt: new Date() });
  await assertFails(deleteDoc(doc(db("emp2"), "claims", "c14")));
  await assertSucceeds(deleteDoc(doc(db("emp"), "claims", "c14")));
});

/* ---------- 領収書・通知・設定 ---------- */
test("領収書：本人・管理者・担当承認者のみ閲覧、変更不可", async () => {
  await seedClaim("c15", base("emp", "submitted"));
  const r = { owner: "emp", claimId: "c15", type: "image/jpeg", name: "a.jpg", size: 10, sha256: "x".repeat(64), data: "AAAA", createdAt: TS() };
  await assertFails(setDoc(doc(db("emp"), "receipts", "r0"), { ...r, type: "text/html" }));
  await assertSucceeds(setDoc(doc(db("emp"), "receipts", "r1"), r));
  await assertSucceeds(getDoc(doc(db("apv"), "receipts", "r1")));
  await assertSucceeds(getDoc(doc(db("adm"), "receipts", "r1")));
  await assertFails(getDoc(doc(db("emp2"), "receipts", "r1")));
  await assertFails(updateDoc(doc(db("emp"), "receipts", "r1"), { name: "b.jpg" }));
  await assertFails(deleteDoc(doc(db("emp"), "receipts", "r1")));
});
test("通知：本人だけが読み、既読にできる", async () => {
  const n = { to: "emp", from: "apv", fromName: "承認者", type: "approved", claimId: "c1", title: "承認されました", body: "", read: false, createdAt: TS() };
  await assertSucceeds(setDoc(doc(db("apv"), "notifications", "n1"), n));
  await assertFails(setDoc(doc(db("apv"), "notifications", "n2"), { ...n, from: "adm" }), "送信者のなりすまし不可");
  await assertFails(getDoc(doc(db("emp2"), "notifications", "n1")));
  await assertSucceeds(updateDoc(doc(db("emp"), "notifications", "n1"), { read: true, readAt: TS() }));
  await assertFails(updateDoc(doc(db("emp"), "notifications", "n1"), { title: "改ざん" }));
});
test("設定・事業部は管理者だけが変更でき、不正な値は拒否", async () => {
  const s = { company: "A", categories: [], companyHolidays: [], closingDay: 31, payDay: 25, payMonthOffset: 1, holidayRule: "before", receiptMin: 1, allowSelfApprove: false, longPendingDays: 5, creditAccount: "未払金" };
  await assertFails(setDoc(doc(db("emp"), "settings", "main"), s));
  await assertSucceeds(setDoc(doc(db("adm"), "settings", "main"), s));
  await assertFails(setDoc(doc(db("adm"), "settings", "main"), { ...s, closingDay: 40 }));
  const dep = { name: "新事業", code: "NEW", active: true, order: 5, updatedAt: TS(), updatedBy: "adm" };
  await assertFails(setDoc(doc(db("emp"), "departments", "new"), { ...dep, updatedBy: "emp" }));
  await assertSucceeds(setDoc(doc(db("adm"), "departments", "new"), dep));
  await assertFails(deleteDoc(doc(db("adm"), "departments", "new")));
});

test("メール確認が済んでいないと会員登録できない", async () => {
  const fs = env.authenticatedContext("n4", { email: "n4@x.jp", email_verified: false }).firestore();
  await assertFails(setDoc(doc(fs, "users", "n4"), { email: "n4@x.jp", name: "x", role: "employee", status: "pending", createdAt: TS(), updatedAt: TS() }));
});
test("許可ドメイン以外のメールアドレスでは会員登録できない", async () => {
  await env.withSecurityRulesDisabled(async ctx => setDoc(doc(ctx.firestore(), "settings", "main"), { allowSelfApprove: false, allowedDomains: ["aperta.co.jp"] }));
  const bad = env.authenticatedContext("n5", { email: "n5@gmail.com", email_verified: true }).firestore();
  await assertFails(setDoc(doc(bad, "users", "n5"), { email: "n5@gmail.com", name: "x", role: "employee", status: "pending", createdAt: TS(), updatedAt: TS() }));
  const ok = env.authenticatedContext("n6", { email: "n6@Aperta.co.jp", email_verified: true }).firestore();
  await assertSucceeds(setDoc(doc(ok, "users", "n6"), { email: "n6@Aperta.co.jp", name: "x", role: "employee", status: "pending", createdAt: TS(), updatedAt: TS() }));
});

test("一般従業員はほかの従業員の会員情報を読めない（管理者・承認者は読める）", async () => {
  await assertFails(getDoc(doc(db("emp"), "users", "emp2")));
  await assertSucceeds(getDoc(doc(db("emp"), "users", "apv")));
  await assertSucceeds(getDoc(doc(db("emp"), "users", "emp")));
  await assertSucceeds(getDoc(doc(db("apv"), "users", "emp")));
  await assertSucceeds(getDoc(doc(db("adm"), "users", "emp2")));
  await assertFails(getDocs(collection(db("emp"), "users")));
  await assertSucceeds(getDocs(query(collection(db("emp"), "users"), where("role", "in", ["owner", "admin", "approver"]))));
});
/* コメントは申請の件数更新と同じバッチで書く */
async function writeComment(u, claimId, n, extra = {}, { bump = true, id } = {}) {
  const fs = db(u);
  const b = writeBatch(fs);
  b.set(doc(fs, "claims", claimId, "comments", id || `c${n}`), { author: u, authorName: users[u]?.name || "x", body: "領収書を追加しました", at: TS(), ...extra });
  if (bump) b.update(doc(fs, "claims", claimId), { commentCount: n, lastCommentAt: TS(), lastCommentBy: u });
  return b.commit();
}
test("コメント：関係者だけが読み書きでき、件数と一緒にしか追加できない", async () => {
  await seedClaim("cm1", base("emp", "submitted"));
  await assertSucceeds(writeComment("emp", "cm1", 1));
  await assertFails(writeComment("emp", "cm1", 2, {}, { bump: false }), "件数を進めずに追加できない");
  await assertFails(writeComment("emp", "cm1", 3), "件数を飛ばせない");
  await assertFails(writeComment("emp", "cm1", 2, { author: "apv" }), "なりすまし不可");
  await assertFails(writeComment("emp2", "cm1", 2), "関係のない従業員は不可");
  await assertSucceeds(writeComment("apv", "cm1", 2, { lineId: "l1", lineLabel: "明細1" }));
  await assertFails(writeComment("apv", "cm1", 3, {}, { id: "zzz" }), "決められた ID 以外は不可");
  await assertSucceeds(getDocs(collection(db("apv"), "claims/cm1/comments")));
  await assertFails(getDocs(collection(db("emp2"), "claims/cm1/comments")));
  await assertFails(updateDoc(doc(db("emp"), "claims/cm1/comments", "c1"), { body: "改ざん" }));
  await assertFails(deleteDoc(doc(db("adm"), "claims/cm1/comments", "c1")));
  await assertFails(updateDoc(doc(db("emp"), "claims", "cm1"), { commentCount: 10, lastCommentAt: TS(), lastCommentBy: "emp" }), "件数だけの改ざん不可");
});
test("コメントの件数更新では、承認済みの申請の内容は変えられない", async () => {
  await seedClaim("cm2", base("emp", "approved"));
  await assertSucceeds(writeComment("emp", "cm2", 1));
  const fs = db("emp"); const b = writeBatch(fs);
  b.set(doc(fs, "claims", "cm2", "comments", "c2"), { author: "emp", authorName: "x", body: "y", at: TS() });
  b.update(doc(fs, "claims", "cm2"), { commentCount: 2, lastCommentAt: TS(), lastCommentBy: "emp", total: 1 });
  await assertFails(b.commit());
});
test("プロフィール画像：本人は小さな JPEG だけ設定でき、管理者はほかの人の画像を削除だけできる", async () => {
  const img = "data:image/jpeg;base64," + "A".repeat(2000);
  const me = (u, p) => updateDoc(doc(db(u), "users", u), { ...p, updatedAt: TS() });
  await assertSucceeds(me("emp", { avatar: img }));
  await assertFails(me("emp", { avatar: "data:image/png;base64,AAAA" }), "JPEG 以外は不可");
  await assertFails(me("emp", { avatar: "data:image/jpeg;base64," + "A".repeat(41000) }), "大きすぎる画像は不可");
  await assertFails(me("emp", { avatar: "javascript:alert(1)" }), "画像以外の文字列は不可");
  await assertFails(updateDoc(doc(db("emp2"), "users", "emp"), { avatar: null, updatedAt: TS() }), "ほかの従業員は変更できない");
  await assertFails(updateDoc(doc(db("adm"), "users", "emp"), { avatar: img.replace("AAAA", "BBBB"), updatedAt: TS(), updatedBy: "adm" }), "管理者でも他人の画像の差し替えは不可");
  await assertSucceeds(updateDoc(doc(db("adm"), "users", "emp"), { avatar: null, updatedAt: TS(), updatedBy: "adm" }));
  await assertSucceeds(me("emp", { avatar: null }));
});

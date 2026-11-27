/* ローカルのエミュレータに確認用データを入れる（本番には使わない）
 *   npm run emulators   … 別ターミナルで起動
 *   npm run seed        … このスクリプト
 * ログイン用（エミュレータ専用のテストアカウント）：各メールアドレス／パスワード DEV_PASSWORD */
import { initializeTestEnvironment } from "@firebase/rules-unit-testing";
import { doc, setDoc, Timestamp } from "firebase/firestore";
import * as D from "../public/js/domain.js";
import { readFileSync } from "node:fs";

const PROJECT = "demo-aperta";
export const DEV_PASSWORD = "aperta-dev-2026";
const AUTH = "http://127.0.0.1:9099";

const people = [
  { key: "owner", email: "owner@aperta.test", name: "青木 誠", role: "owner", dept: "admin", title: "代表社員" },
  { key: "keiri", email: "keiri@aperta.test", name: "佐藤 美咲", role: "admin", dept: "admin", title: "経理" },
  { key: "it_mgr", email: "it.manager@aperta.test", name: "井上 健太", role: "approver", dept: "it", title: "事業部長" },
  { key: "it1", email: "tanaka@aperta.test", name: "田中 翔", role: "employee", dept: "it", title: "エンジニア", approver: "it_mgr" },
  { key: "it2", email: "nakamura@aperta.test", name: "中村 彩", role: "employee", dept: "it", title: "デザイナー", approver: "it_mgr" },
  { key: "veltis_mgr", email: "veltis.manager@aperta.test", name: "木村 大輔", role: "approver", dept: "veltis", title: "店長" },
  { key: "veltis1", email: "kobayashi@aperta.test", name: "小林 拓海", role: "employee", dept: "veltis", title: "施工スタッフ", approver: "veltis_mgr" },
  { key: "civil_mgr", email: "civil.manager@aperta.test", name: "山本 剛", role: "approver", dept: "civil", title: "現場所長" },
  { key: "civil1", email: "watanabe@aperta.test", name: "渡辺 隆", role: "employee", dept: "civil", title: "作業員", approver: "civil_mgr", payout: "cash" },
  { key: "civil2", email: "ito@aperta.test", name: "伊藤 修", role: "employee", dept: "civil", title: "重機オペレーター", approver: "civil_mgr" },
  { key: "newbie", email: "new.member@aperta.test", name: "松本 優", role: "employee", dept: null, title: null, status: "pending" },
];

/* エミュレータでは管理者権限でメール確認済みにできる */
async function verify(localId) {
  await fetch(`${AUTH}/identitytoolkit.googleapis.com/v1/accounts:update?key=demo-key`, { method: "POST", headers: { "content-type": "application/json", authorization: "Bearer owner" }, body: JSON.stringify({ localId, emailVerified: true }) });
  return localId;
}
async function authUser(email) {
  const r = await fetch(`${AUTH}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo-key`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email, password: DEV_PASSWORD, returnSecureToken: true }) });
  const j = await r.json();
  if (j.localId) return verify(j.localId);
  if (j.error?.message === "EMAIL_EXISTS") {
    const s = await fetch(`${AUTH}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo-key`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email, password: DEV_PASSWORD, returnSecureToken: true }) });
    return verify((await s.json()).localId);
  }
  throw new Error(JSON.stringify(j));
}

let seed = 7;
const rnd = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
const pick = a => a[Math.floor(rnd() * a.length)];
const ts = s => Timestamp.fromDate(new Date(s + "T10:00:00+09:00"));

const env = await initializeTestEnvironment({ projectId: PROJECT, firestore: { host: "127.0.0.1", port: 8080, rules: readFileSync(new URL("../firestore.rules", import.meta.url), "utf8") } });
await env.clearFirestore();
const uid = {};
for (const p of people) uid[p.key] = await authUser(p.email);

await env.withSecurityRulesDisabled(async ctx => {
  const db = ctx.firestore();
  const st = D.normalizeSettings({});
  await setDoc(doc(db, "settings", "main"), { ...st, company: "合同会社Aperta" });
  for (const [i, d] of D.DEFAULT_DEPARTMENTS.entries()) await setDoc(doc(db, "departments", d.code.toLowerCase()), { name: d.name, code: d.code, active: true, order: i + 1, updatedAt: Timestamp.now(), updatedBy: uid.owner });
  await setDoc(doc(db, "meta", "owner"), { uid: uid.owner, at: Date.now() });
  for (const p of people) {
    await setDoc(doc(db, "users", uid[p.key]), {
      email: p.email, name: p.name, role: p.role, status: p.status || "active", departmentId: p.dept, title: p.title, approverId: p.approver ? uid[p.approver] : null,
      payoutMethod: p.payout || "bank", employeeNo: p.status ? null : String(1000 + people.indexOf(p)), createdAt: Timestamp.now(), updatedAt: Timestamp.now(),
    });
  }
  await setDoc(doc(db, "announcements", "a1"), { title: "年末年始の精算スケジュール", body: "12月分の締めは12月26日（金）です。12/29〜1/3は会社休日のため、精算は1月の定期精算日になります。", level: "important", active: true, createdAt: Timestamp.now(), createdBy: uid.keiri, createdByName: "佐藤 美咲" });

  const today = D.ymd(new Date());
  const EXP = {
    it: [["新聞図書費", "Amazon.co.jp", "技術書籍（React設計）", [2500, 4800]], ["通信費", "さくらインターネット", "検証用サーバー利用料", [1100, 5500]], ["会議費", "スターバックス 博多駅店", "顧客との打ち合わせ（2名）", [980, 2400]], ["消耗品費", "ヨドバシカメラ", "USB-Cハブ・ケーブル", [2980, 8800]]],
    veltis: [["材料・資材費", "モノタロウ", "コーティング剤・マイクロファイバー", [6800, 32000]], ["消耗品費", "コーナン", "養生テープ・洗剤", [1200, 5400]], ["車両費（燃料・駐車場）", "ENEOS", "出張施工の燃料代", [3000, 7800]], ["接待交際費", "焼肉 たけ", "法人顧客との会食（4名）", [18000, 42000]]],
    civil: [["材料・資材費", "ホームセンターグッデイ", "測量杭・水糸", [2400, 12800]], ["車両費（燃料・駐車場）", "タイムズ", "現場近隣の駐車場代", [800, 2400]], ["消耗品費", "ワークマン", "安全手袋・保護メガネ", [1800, 6200]], ["会議費", "セブンイレブン", "現場打ち合わせ用飲料", [600, 1800]]],
  };
  const ROUTES = { it: [["博多", "天神", 210], ["博多", "小倉", 1310]], veltis: [["西鉄久留米", "西鉄福岡（天神）", 680]], civil: [["博多", "香椎", 280], ["天神", "大橋", 270]] };
  const owners = ["it1", "it2", "veltis1", "civil1", "civil2", "keiri", "it_mgr"];
  let n = 0;
  const audit = async (id, c, rev, action, to, actor, at, comment = "") => setDoc(doc(db, "audit", `${id}_${rev}`), { claimId: id, rev, owner: c.owner, approverId: c.approverId, actor, actorName: people.find(p => uid[p.key] === actor)?.name || "", action, from: null, to, comment, changes: [], amount: c.total, at: ts(at) });
  for (let m = 5; m >= 0; m--) {
    const ym = D.addMonths(D.ymOf(today), -m);
    for (const ok of owners) {
      const p = people.find(x => x.key === ok);
      const dept = p.dept;
      const count = m === 0 ? 2 : 1 + Math.floor(rnd() * 2);
      for (let k = 0; k < count; k++) {
        n++;
        const day = String(1 + Math.floor(rnd() * 26)).padStart(2, "0");
        let date = `${ym}-${day}`; if (date > today) date = today;
        const transport = rnd() < .3;
        let lines;
        if (transport) {
          const [from, to, fare] = pick(ROUTES[dept] || ROUTES.it);
          const days = 1 + Math.floor(rnd() * 4);
          const dates = [...new Set([...Array(days)].map((_, i) => D.addDays(date, -i)))].sort();
          lines = [{ id: "l1", date: dates[0], dates, from, to, mode: "train", trip: "round", fare, amount: 0, purpose: dept === "civil" ? "現場への移動" : "顧客先訪問", receiptId: null }];
          lines[0].amount = D.transportAmount(lines[0]);
        } else {
          const nl = 1 + Math.floor(rnd() * 3);
          lines = [...Array(nl)].map((_, i) => { const [category, payee, purpose, [lo, hi]] = pick(EXP[dept] || EXP.it); return { id: "l" + i, date: D.addDays(date, -i), category, amount: Math.round((lo + rnd() * (hi - lo)) / 10) * 10, taxRate: category === "会議費" && payee.includes("セブン") ? "8" : "10", amount8: 0, payee, purpose, payMethod: pick(["cash", "card", "ic", "qr"]), invoiceNo: rnd() < .6 ? "T" + String(Math.floor(1e12 + rnd() * 9e12)) : "", receiptId: null, note: "" }; });
        }
        const total = D.sumInt(lines, l => l.amount);
        const dates = D.claimDates(lines);
        // 古い月ほど精算済み、今月ほど未処理
        const r = rnd();
        const status = m >= 2 ? (r < .9 ? "paid" : "rejected") : m === 1 ? (r < .5 ? "paid" : r < .75 ? "scheduled" : "approved") : (r < .45 ? "submitted" : r < .6 ? "approved" : r < .7 ? "returned" : r < .82 ? "draft" : "scheduled");
        const id = `seed${String(n).padStart(3, "0")}`;
        const submitted = D.addDays(dates.lastDate, 1 + Math.floor(rnd() * 3)) > today ? today : D.addDays(dates.lastDate, 1 + Math.floor(rnd() * 3));
        const approver = p.approver ? uid[p.approver] : null;
        const decider = approver || uid.keiri;
        const c = {
          schema: 2, no: `EX-${ym.slice(2, 4)}${ym.slice(5)}-${String(n).padStart(5, "0").replace(/0/g, "A")}`, owner: uid[ok], ownerName: p.name, kind: transport ? "transport" : "expense", transportType: transport ? (rnd() < .3 ? "commute" : "business") : null,
          departmentId: dept, title: "", lines, total, lineCount: lines.length, ...dates, desiredPayDate: null, note: "", status, approverId: status === "draft" ? null : approver,
          submittedAt: status === "draft" ? null : ts(submitted), createdAt: ts(dates.firstDate), updatedAt: ts(submitted), updatedBy: uid[ok], rev: 1,
        };
        await audit(id, c, 1, status === "draft" ? "create" : "submit", status === "draft" ? "draft" : "submitted", uid[ok], submitted);
        if (["approved", "scheduled", "paid", "returned", "rejected"].includes(status)) {
          const at = D.addDays(submitted, 1) > today ? today : D.addDays(submitted, 1);
          Object.assign(c, { decidedAt: ts(at), decidedBy: decider, decisionComment: status === "returned" ? "領収書の金額と入力金額が一致しません。確認してください。" : status === "rejected" ? "私的な支出のため経費として認められません。" : "", rev: 2 });
          if (!["returned", "rejected"].includes(status)) Object.assign(c, { approvedAt: ts(at), approvedBy: decider });
          await audit(id, c, 2, status === "returned" ? "return" : status === "rejected" ? "reject" : "approve", status === "returned" || status === "rejected" ? status : "approved", decider, at, c.decisionComment);
        }
        if (["scheduled", "paid"].includes(status)) {
          const pay = D.standardPayDate(submitted, st);
          Object.assign(c, { scheduledPayDate: pay < today && status === "scheduled" ? D.standardPayDate(today, st) : pay, payMethod: p.payout || "bank", scheduledAt: ts(D.addDays(submitted, 2) > today ? today : D.addDays(submitted, 2)), scheduledBy: uid.keiri, adhoc: false, rev: 3 });
          await audit(id, c, 3, "schedule", "scheduled", uid.keiri, D.addDays(submitted, 2) > today ? today : D.addDays(submitted, 2));
        }
        if (status === "paid") { Object.assign(c, { paidAt: ts(c.scheduledPayDate), paidBy: uid.keiri, payRef: "総合振込", rev: 4 }); await audit(id, c, 4, "pay", "paid", uid.keiri, c.scheduledPayDate); }
        c.updatedBy = c.rev > 1 ? (c.paidBy || c.scheduledBy || c.decidedBy || uid[ok]) : uid[ok];
        await setDoc(doc(db, "claims", id), c);
      }
    }
  }
  console.log(`申請 ${n}件を作成しました`);
});
await env.cleanup();
console.log("ログイン（エミュレータ専用）：owner@aperta.test（オーナー）／keiri@aperta.test（管理者）／it.manager@aperta.test（承認者）／tanaka@aperta.test（一般）");
console.log("パスワード：" + DEV_PASSWORD);

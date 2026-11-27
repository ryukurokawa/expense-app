/* 業務ロジック（画面・通信に依存しない純粋な関数）
 * 金額はすべて「円の整数」で扱う。小数は受け付けず、計算も整数のみで行う。
 * ここはブラウザと Node.js のテストの両方から読み込む。 */

export const MAX_LINES = 15; // Firestore ルールの式数上限（1リクエスト1000式）に合わせる。交通費は1明細に複数日をまとめられる
export const MAX_LINE_AMOUNT = 10_000_000;
export const MAX_TOTAL = 10_000_000;

/* ---------- 権限 ---------- */
export const ROLES = {
  owner:    { label: "オーナー",   rank: 4 },
  admin:    { label: "管理者",     rank: 3 },
  approver: { label: "承認担当者", rank: 2 },
  employee: { label: "一般従業員", rank: 1 },
};
export const ACCOUNT_STATUS = {
  pending:  { label: "承認待ち" },
  active:   { label: "有効" },
  disabled: { label: "無効" },
};
export const isAdminRole = r => r === "owner" || r === "admin";
export const canApproveRole = r => r === "owner" || r === "admin" || r === "approver";

/* ---------- 申請のステータス ---------- */
export const STATUS = {
  draft:     { label: "下書き",   tone: "neutral" },
  submitted: { label: "承認待ち", tone: "info" },
  returned:  { label: "差し戻し", tone: "warn" },
  rejected:  { label: "却下",     tone: "danger" },
  withdrawn: { label: "取り下げ", tone: "neutral" },
  approved:  { label: "承認済み", tone: "success" },
  scheduled: { label: "支払予定", tone: "accent" },
  paid:      { label: "精算済み", tone: "paid" },
};
/* 精算フローの主経路（進捗表示用） */
export const FLOW = ["draft", "submitted", "approved", "scheduled", "paid"];
/* 承認済み以降で、まだ支払っていない（＝会社の未払い） */
export const UNPAID = ["approved", "scheduled"];
/* 集計の対象にする（申請として有効な）状態 */
export const COUNTED = ["submitted", "approved", "scheduled", "paid"];

/* 誰がどの状態からどの状態へ動かせるか。サーバー側のルール（firestore.rules）と同じ内容 */
export const TRANSITIONS = {
  submit:     { from: ["draft", "returned", "withdrawn"], to: "submitted", by: "owner" },
  withdraw:   { from: ["submitted"], to: "withdrawn", by: "owner" },
  approve:    { from: ["submitted"], to: "approved",  by: "approver" },
  return:     { from: ["submitted"], to: "returned",  by: "approver" },
  reject:     { from: ["submitted"], to: "rejected",  by: "approver" },
  unapprove:  { from: ["approved"],  to: "submitted", by: "admin" },
  schedule:   { from: ["approved", "scheduled"], to: "scheduled", by: "admin" },
  unschedule: { from: ["scheduled"], to: "approved",  by: "admin" },
  pay:        { from: ["scheduled"], to: "paid",      by: "admin" },
  unpay:      { from: ["paid"],      to: "scheduled", by: "admin" },
};
export const ACTION_LABEL = {
  create: "作成", save: "下書き保存", submit: "申請", resubmit: "再申請", edit: "内容を訂正",
  withdraw: "取り下げ", approve: "承認", return: "差し戻し", reject: "却下", unapprove: "承認を取り消し",
  schedule: "支払予定日を設定", reschedule: "支払予定日を変更", unschedule: "支払予定を解除",
  pay: "精算完了", unpay: "精算完了を取り消し", comment: "コメント",
};
export function canTransition(action, claim, actor, settings = {}) {
  const t = TRANSITIONS[action];
  if (!t || !claim || !actor) return false;
  if (!t.from.includes(claim.status)) return false;
  if (actor.status !== "active") return false;
  if (t.by === "owner") return claim.owner === actor.uid;
  if (t.by === "admin") return isAdminRole(actor.role);
  if (t.by === "approver") {
    if (claim.owner === actor.uid && !settings.allowSelfApprove) return false;
    if (isAdminRole(actor.role)) return true;
    return actor.role === "approver" && claim.approverId === actor.uid;
  }
  return false;
}
export const editableByOwner = st => st === "draft" || st === "returned" || st === "withdrawn";

/* ---------- 金額 ---------- */
/* 入力文字列 → 円の整数。全角数字・カンマ・円記号を許容。小数・負数・桁あふれは null */
export function parseYen(v) {
  if (typeof v === "number") return Number.isSafeInteger(v) && v >= 0 ? v : null;
  const s = String(v ?? "").trim()
    .replace(/[０-９]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xFEE0))
    .replace(/[,，、\s円¥￥]/g, "");
  if (!/^\d{1,9}$/.test(s)) return null;
  return Number(s);
}
export const yen = n => "¥" + (Number(n) || 0).toLocaleString("ja-JP");
export const yenPlain = n => (Number(n) || 0).toLocaleString("ja-JP");
export function sumInt(list, f = x => x) {
  let s = 0;
  for (const x of list) { const v = f(x); if (Number.isSafeInteger(v)) s += v; }
  return s;
}
/* 税込金額から内税の消費税（1円未満切り捨て）。整数演算のみ */
export const taxOf = (gross, rate) => Math.floor((gross * rate) / (100 + rate));
export const TAX = { "10": "10%", "8": "8%（軽減）", mix: "10%・8%混在", none: "対象外" };
export function taxSplit(line) {
  const a = line.amount | 0, r = line.taxRate || "10";
  if (r === "8") return { g10: 0, g8: a, gx: 0 };
  if (r === "none") return { g10: 0, g8: 0, gx: a };
  if (r === "mix") { const e = Math.min(a, Math.max(0, line.amount8 | 0)); return { g10: a - e, g8: e, gx: 0 }; }
  return { g10: a, g8: 0, gx: 0 };
}

/* ---------- 経費・交通費の選択肢 ---------- */
export const DEFAULT_CATEGORIES = [
  { name: "旅費交通費", account: "旅費交通費" },
  { name: "宿泊費", account: "旅費交通費" },
  { name: "会議費", account: "会議費" },
  { name: "接待交際費", account: "接待交際費" },
  { name: "消耗品費", account: "消耗品費" },
  { name: "通信費", account: "通信費" },
  { name: "車両費（燃料・駐車場）", account: "車両費" },
  { name: "材料・資材費", account: "消耗品費" },
  { name: "新聞図書費", account: "新聞図書費" },
  { name: "研修費", account: "研修費" },
  { name: "支払手数料", account: "支払手数料" },
  { name: "雑費", account: "雑費" },
];
export const PAY_METHODS = {
  cash: "現金", card: "個人のクレジットカード", ic: "交通系IC・電子マネー", qr: "QRコード決済", other: "その他",
};
export const PAYOUT_METHODS = { bank: "銀行振込", cash: "現金" };
export const TRANSIT_MODES = {
  train: "電車", shinkansen: "新幹線", bus: "バス", taxi: "タクシー", air: "飛行機", ship: "船", car: "自家用車（燃料実費）", other: "その他",
};
export const TRIP = { oneway: "片道", round: "往復" };
export const TRANSPORT_TYPES = { business: "業務交通費", commute: "通勤交通費" };
/* 交通費の明細：片道運賃 × (往復なら2) × 利用日数 */
export function transportAmount(l) {
  const fare = Number.isSafeInteger(l.fare) ? l.fare : 0;
  const days = Array.isArray(l.dates) && l.dates.length ? l.dates.length : 1;
  return fare * (l.trip === "round" ? 2 : 1) * days;
}
export const DEFAULT_DEPARTMENTS = [
  { code: "IT", name: "IT・システム開発事業" },
  { code: "VELTIS", name: "カーコーティング事業（VELTIS）" },
  { code: "CIVIL", name: "土木事業" },
  { code: "ADMIN", name: "管理部門" },
];

export const DEFAULT_SETTINGS = {
  company: "合同会社Aperta",
  categories: DEFAULT_CATEGORIES,
  receiptMin: 1,              // この金額以上は領収書必須（交通費の電車・バスは除く）
  allowSelfApprove: false,
  creditAccount: "未払金",
  closingDay: 31,             // 締め日（31＝月末）
  payMonthOffset: 1,          // 支払月（0＝当月、1＝翌月）
  payDay: 25,                 // 支払日（31＝月末）
  holidayRule: "before",      // 支払日が休日のとき：before＝前営業日 / after＝翌営業日
  companyHolidays: [],        // 会社独自の休日（YYYY-MM-DD）
  longPendingDays: 5,         // 何日以上処理されていない申請を「長期未処理」とするか
  deadlineNoticeDays: 3,      // 締め日の何日前から通知するか
  allowedDomains: [],         // 会員登録できるメールのドメイン（空なら制限なし）
};
export function normalizeSettings(d = {}) {
  const s = { ...DEFAULT_SETTINGS, ...d };
  s.categories = Array.isArray(d.categories) && d.categories.length
    ? d.categories.map(c => typeof c === "string" ? { name: c, account: c } : { name: String(c.name), account: String(c.account || c.name) })
    : DEFAULT_CATEGORIES;
  s.companyHolidays = Array.isArray(d.companyHolidays) ? d.companyHolidays.filter(isDateStr) : [];
  s.allowedDomains = Array.isArray(d.allowedDomains) ? d.allowedDomains.map(x => String(x).toLowerCase()) : [];
  return s;
}

/* ---------- 日付 ---------- */
const pad = n => String(n).padStart(2, "0");
export const isDateStr = s => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s);
export const ymd = d => d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
export const parseYmd = s => { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d); };
export const addDays = (s, n) => { const d = parseYmd(s); d.setDate(d.getDate() + n); return ymd(d); };
export const ymOf = s => (s || "").slice(0, 7);
export const lastDayOfMonth = (y, m) => new Date(y, m, 0).getDate(); // m は 1〜12
export function addMonths(ym, n) { const [y, m] = ym.split("-").map(Number); const d = new Date(y, m - 1 + n, 1); return d.getFullYear() + "-" + pad(d.getMonth() + 1); }
export const daysBetween = (a, b) => Math.round((parseYmd(b) - parseYmd(a)) / 86400000);

/* 日本の国民の祝日（内閣府の規定に基づく計算。2000〜2099年）
 * 春分・秋分は天文計算の近似式。臨時の祝日の変更（五輪のような特例）は会社独自の休日で補ってください。 */
const holidayCache = new Map();
export function jpHolidays(year) {
  if (holidayCache.has(year)) return holidayCache.get(year);
  const h = new Map();
  const add = (m, d, name) => h.set(`${year}-${pad(m)}-${pad(d)}`, name);
  const nthMonday = (m, n) => { const first = new Date(year, m - 1, 1).getDay(); return 1 + ((8 - first) % 7) + (n - 1) * 7; };
  add(1, 1, "元日");
  add(1, nthMonday(1, 2), "成人の日");
  add(2, 11, "建国記念の日");
  if (year >= 2020) add(2, 23, "天皇誕生日");
  const shunbun = Math.floor(20.8431 + 0.242194 * (year - 1980) - Math.floor((year - 1980) / 4));
  add(3, shunbun, "春分の日");
  add(4, 29, "昭和の日");
  add(5, 3, "憲法記念日"); add(5, 4, "みどりの日"); add(5, 5, "こどもの日");
  add(7, nthMonday(7, 3), "海の日");
  add(8, 11, "山の日");
  add(9, nthMonday(9, 3), "敬老の日");
  const shubun = Math.floor(23.2488 + 0.242194 * (year - 1980) - Math.floor((year - 1980) / 4));
  add(9, shubun, "秋分の日");
  add(10, nthMonday(10, 2), "スポーツの日");
  add(11, 3, "文化の日");
  add(11, 23, "勤労感謝の日");
  // 国民の休日（祝日に挟まれた平日）
  const sorted = [...h.keys()].sort();
  for (let i = 0; i < sorted.length - 1; i++) {
    const mid = addDays(sorted[i], 1);
    if (addDays(mid, 1) === sorted[i + 1] && parseYmd(mid).getDay() !== 0 && !h.has(mid)) h.set(mid, "国民の休日");
  }
  // 振替休日（祝日が日曜なら、その後の最初の平日）
  for (const day of [...h.keys()].sort()) {
    if (parseYmd(day).getDay() === 0) {
      let d = addDays(day, 1);
      while (h.has(d)) d = addDays(d, 1);
      h.set(d, "振替休日");
    }
  }
  holidayCache.set(year, h);
  return h;
}
export function holidayName(s, companyHolidays = []) {
  if (companyHolidays.includes(s)) return "会社休日";
  return jpHolidays(Number(s.slice(0, 4))).get(s) || null;
}
export function isBusinessDay(s, companyHolidays = []) {
  const w = parseYmd(s).getDay();
  return w !== 0 && w !== 6 && !holidayName(s, companyHolidays);
}
export function adjustToBusinessDay(s, rule = "before", companyHolidays = []) {
  let d = s, guard = 0;
  while (!isBusinessDay(d, companyHolidays) && guard++ < 31) d = addDays(d, rule === "after" ? 1 : -1);
  return d;
}

/* ---------- 締め日・支払日 ---------- */
function dayIn(ym, day) { const [y, m] = ym.split("-").map(Number); return `${ym}-${pad(Math.min(day, lastDayOfMonth(y, m)))}`; }
/* その日付が属する締め期間の締め日 */
export function closingDateFor(dateStr, st) {
  const ym = ymOf(dateStr);
  const close = dayIn(ym, st.closingDay);
  return dateStr <= close ? close : dayIn(addMonths(ym, 1), st.closingDay);
}
/* 締め日 → 定期の支払日（休日なら前後の営業日へ） */
export function payDateForClosing(closeStr, st) {
  const base = dayIn(addMonths(ymOf(closeStr), st.payMonthOffset | 0), st.payDay);
  return adjustToBusinessDay(base, st.holidayRule, st.companyHolidays);
}
/* 申請（提出日）に対する標準の支払予定日 */
export const standardPayDate = (submittedDate, st) => payDateForClosing(closingDateFor(submittedDate, st), st);
/* 今日から見た次の締め日と、その分の支払日 */
export function nextCycle(today, st) {
  const closing = closingDateFor(today, st);
  return { closing, payDate: payDateForClosing(closing, st), daysToClosing: daysBetween(today, closing) };
}

/* ---------- 申請の集計・検証 ---------- */
export function claimTotal(c) { return sumInt(c.lines || [], l => l.amount); }
export function claimDates(lines) {
  const ds = (lines || []).map(l => l.date).filter(isDateStr).sort();
  return { firstDate: ds[0] || null, lastDate: ds[ds.length - 1] || null };
}
export function needsReceipt(line, kind, st) {
  const min = Number(st.receiptMin) || 0;
  if (min <= 0) return false;
  if (kind === "transport" && ["train", "bus", "shinkansen"].includes(line.mode)) return false; // 公共交通機関は領収書なしでも可（区間で確認）
  return (line.amount | 0) >= min;
}
const INVOICE_RE = /^T\d{13}$/;
/* 明細の検証。full=true は申請時（必須項目すべて）。戻り値は {フィールド名: メッセージ} */
export function validateLine(l, kind, st, { full = true, today } = {}) {
  const e = {};
  if (!Number.isSafeInteger(l.amount) || l.amount < 0 || l.amount > MAX_LINE_AMOUNT) e.amount = "金額を正しく入力してください（1円〜1,000万円）";
  else if (full && l.amount < 1) e.amount = "1円以上の金額を入力してください";
  if (full) {
    if (!isDateStr(l.date)) e.date = "利用日を入力してください";
    else if (today && l.date > today) e.date = "未来の日付は申請できません";
    if (kind === "transport") {
      if (!Number.isSafeInteger(l.fare) || l.fare < 1) e.fare = "片道の運賃を入力してください";
      else if (l.amount !== transportAmount(l)) e.amount = "金額が運賃と日数から計算した値と一致しません";
      if (Array.isArray(l.dates) && l.dates.some(x => !isDateStr(x) || (today && x > today))) e.date = "利用日に未来の日付が含まれています";
      if (!l.from) e.from = "出発地を入力してください";
      if (!l.to) e.to = "到着地を入力してください";
      if (!TRANSIT_MODES[l.mode]) e.mode = "交通機関を選んでください";
      if (!TRIP[l.trip]) e.trip = "片道・往復を選んでください";
    } else {
      if (!l.category) e.category = "経費カテゴリを選んでください";
      if (!l.payee) e.payee = "支払先を入力してください";
      if (!PAY_METHODS[l.payMethod]) e.payMethod = "支払方法を選んでください";
    }
    if (!l.purpose) e.purpose = "利用目的を入力してください";
    if (needsReceipt(l, kind, st) && !l.receiptId) e.receipt = "領収書を添付してください";
  }
  if (kind !== "transport") {
    if (l.invoiceNo && !INVOICE_RE.test(l.invoiceNo)) e.invoiceNo = "「T」＋13桁の数字で入力してください";
    if (l.taxRate === "mix" && (full || l.amount8) && !(l.amount8 > 0 && l.amount8 < l.amount)) e.amount8 = "合計より小さい金額を入力してください";
  }
  return e;
}
export function validateClaim(c, st, opts = {}) {
  const errors = { lines: (c.lines || []).map(l => validateLine(l, c.kind, st, opts)) };
  const full = opts.full !== false;
  if (!c.lines || !c.lines.length) errors.form = "明細を1件以上入力してください";
  else if (c.lines.length > MAX_LINES) errors.form = `明細は${MAX_LINES}件までです`;
  if (full && !c.departmentId) errors.departmentId = "事業部を選んでください";
  if (full && c.kind === "transport" && !TRANSPORT_TYPES[c.transportType]) errors.transportType = "通勤・業務の区別を選んでください";
  const total = claimTotal(c);
  if (total > MAX_TOTAL) errors.form = "1回の申請の合計は1,000万円までです。分けて申請してください";
  if (c.desiredPayDate && !isDateStr(c.desiredPayDate)) errors.desiredPayDate = "日付を正しく入力してください";
  const ok = !errors.form && !errors.departmentId && !errors.transportType && !errors.desiredPayDate && errors.lines.every(x => !Object.keys(x).length);
  return { ok, errors };
}
/* 二重申請の検出用キー（利用日・金額・支払先/区間が同じ明細） */
export function lineKey(l, kind) {
  const who = kind === "transport" ? `${l.from}>${l.to}` : (l.payee || "");
  return `${l.date}|${l.amount}|${who.replace(/\s/g, "").toLowerCase()}`;
}
export function findDuplicates(claim, others) {
  const keys = new Map();
  for (const o of others) {
    if (o.id === claim.id || !COUNTED.includes(o.status)) continue;
    for (const l of o.lines || []) keys.set(lineKey(l, o.kind), o);
  }
  const hits = [];
  (claim.lines || []).forEach((l, i) => { const o = keys.get(lineKey(l, claim.kind)); if (o) hits.push({ index: i, claim: o }); });
  return hits;
}
/* 二つの申請の差分（訂正履歴用） */
export function diffClaim(a, b) {
  const ch = [];
  const fields = [["departmentId", "事業部"], ["title", "件名"], ["transportType", "区分"], ["desiredPayDate", "精算希望日"], ["note", "備考"]];
  for (const [k, label] of fields) if ((a[k] ?? "") !== (b[k] ?? "")) ch.push({ f: label, o: a[k] ?? "", n: b[k] ?? "" });
  const al = a.lines || [], bl = b.lines || [];
  if (claimTotal(a) !== claimTotal(b)) ch.push({ f: "合計金額", o: yen(claimTotal(a)), n: yen(claimTotal(b)) });
  if (al.length !== bl.length) ch.push({ f: "明細数", o: String(al.length), n: String(bl.length) });
  const LF = [["date", "利用日"], ["amount", "金額"], ["category", "カテゴリ"], ["payee", "支払先"], ["purpose", "目的"], ["from", "出発地"], ["to", "到着地"], ["receiptId", "領収書"]];
  const n = Math.min(al.length, bl.length);
  for (let i = 0; i < n; i++) for (const [k, label] of LF) {
    if ((al[i][k] ?? "") !== (bl[i][k] ?? "")) ch.push({ f: `明細${i + 1} ${label}`, o: k === "amount" ? yen(al[i][k]) : k === "receiptId" ? (al[i][k] ? "あり" : "なし") : String(al[i][k] ?? ""), n: k === "amount" ? yen(bl[i][k]) : k === "receiptId" ? (bl[i][k] ? "あり" : "なし") : String(bl[i][k] ?? "") });
  }
  return ch.slice(0, 40);
}

/* ---------- 集計 ---------- */
export function groupSum(items, keyFn, amountFn = x => x.total | 0) {
  const m = new Map();
  for (const x of items) {
    const k = keyFn(x);
    const cur = m.get(k) || { key: k, amount: 0, count: 0 };
    cur.amount += amountFn(x); cur.count++;
    m.set(k, cur);
  }
  return [...m.values()].sort((a, b) => b.amount - a.amount);
}
/* 明細単位に展開（カテゴリ別集計・CSV 用） */
export function flattenLines(claims) {
  const out = [];
  for (const c of claims) (c.lines || []).forEach((l, i) => out.push({ claim: c, line: l, index: i }));
  return out;
}
export const lineCategory = (c, l) => c.kind === "transport" ? (c.transportType === "commute" ? "通勤交通費" : "旅費交通費") : (l.category || "未分類");
export function monthRange(endYm, n) { const out = []; for (let i = n - 1; i >= 0; i--) out.push(addMonths(endYm, -i)); return out; }
export function pctChange(cur, prev) { if (!prev) return cur ? null : 0; return Math.round(((cur - prev) / prev) * 1000) / 10; }

/* ---------- CSV ---------- */
export function csvCell(v) {
  let s = v == null ? "" : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;           // 表計算ソフトの数式実行を防ぐ
  return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}
export const csvJoin = rows => "﻿" + rows.map(r => r.map(csvCell).join(",")).join("\r\n") + "\r\n";

/* ---------- 申請番号 ---------- */
const B32 = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export function claimNo(date = new Date(), rnd = Math.random) {
  let s = ""; for (let i = 0; i < 5; i++) s += B32[Math.floor(rnd() * B32.length)];
  return `EX-${String(date.getFullYear()).slice(2)}${pad(date.getMonth() + 1)}-${s}`;
}

/* 会員登録の許可ドメインの入力を正規化（"@aperta.co.jp" → "aperta.co.jp"）。不正な値があれば null */
export function parseDomains(text) {
  const list = [...new Set(String(text || "").split(/[\s,、]+/).map(x => x.trim().toLowerCase().replace(/^@/, "")).filter(Boolean))];
  return list.every(x => /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(x)) ? list : null;
}

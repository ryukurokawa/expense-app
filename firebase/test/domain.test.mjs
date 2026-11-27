import { test } from "node:test";
import assert from "node:assert/strict";
import * as D from "../public/js/domain.js";

test("祝日：2026年", () => {
  const h = D.jpHolidays(2026);
  for (const d of ["2026-01-01","2026-01-12","2026-02-11","2026-02-23","2026-03-20","2026-04-29","2026-05-03","2026-05-04","2026-05-05","2026-05-06","2026-07-20","2026-08-11","2026-09-21","2026-09-22","2026-09-23","2026-10-12","2026-11-03","2026-11-23"])
    assert.ok(h.has(d), d);
  assert.equal(h.get("2026-05-06"), "振替休日");
  assert.equal(h.get("2026-09-22"), "国民の休日");
  assert.equal(h.size, 18);
});
test("祝日：2025年の振替休日", () => {
  const h = D.jpHolidays(2025);
  for (const d of ["2025-02-24","2025-05-06","2025-11-24","2025-03-20","2025-09-23"]) assert.ok(h.has(d), d);
});
test("金額の解析は整数のみ", () => {
  assert.equal(D.parseYen("1,234"), 1234);
  assert.equal(D.parseYen("１２３４円"), 1234);
  assert.equal(D.parseYen("¥ 5,000"), 5000);
  assert.equal(D.parseYen("12.5"), null);
  assert.equal(D.parseYen("-3"), null);
  assert.equal(D.parseYen("1234567890"), null);
  assert.equal(D.parseYen(""), null);
});
test("消費税は整数で切り捨て", () => {
  assert.equal(D.taxOf(1100, 10), 100);
  assert.equal(D.taxOf(1080, 8), 80);
  assert.equal(D.taxOf(999, 10), 90);
  assert.deepEqual(D.taxSplit({ amount: 3000, taxRate: "mix", amount8: 1080 }), { g10: 1920, g8: 1080, gx: 0 });
});
test("合計に小数誤差が出ない", () => {
  const c = { lines: Array.from({ length: 15 }, () => ({ amount: 666666 })) };
  assert.equal(D.claimTotal(c), 9999990);
});
test("締め日・支払日（月末締め翌月25日、休日は前営業日）", () => {
  const st = D.normalizeSettings({});
  assert.equal(D.closingDateFor("2026-11-26", st), "2026-11-30");
  // 2026-12-25 は金曜
  assert.equal(D.standardPayDate("2026-11-26", st), "2026-12-25");
  // 2027-01-25 は月曜、2026-10-25 は日曜 → 23日(金)
  assert.equal(D.standardPayDate("2026-09-10", st), "2026-10-23");
  // 20日締め：21日以降は翌期間
  const st20 = D.normalizeSettings({ closingDay: 20 });
  assert.equal(D.closingDateFor("2026-11-21", st20), "2026-12-20");
  assert.equal(D.closingDateFor("2026-11-20", st20), "2026-11-20");
  // 翌営業日ルール
  const after = D.normalizeSettings({ holidayRule: "after" });
  assert.equal(D.standardPayDate("2026-09-10", after), "2026-10-26");
  // 2月の月末
  assert.equal(D.closingDateFor("2027-02-10", st), "2027-02-28");
});
test("会社休日も避ける", () => {
  const st = D.normalizeSettings({ companyHolidays: ["2026-12-25"] });
  assert.equal(D.standardPayDate("2026-11-26", st), "2026-12-24");
});
test("状態遷移の権限", () => {
  const emp = { uid: "e", role: "employee", status: "active" };
  const apv = { uid: "a", role: "approver", status: "active" };
  const adm = { uid: "m", role: "admin", status: "active" };
  const c = { owner: "e", status: "submitted", approverId: "a" };
  assert.ok(D.canTransition("approve", c, apv));
  assert.ok(!D.canTransition("approve", c, emp));
  assert.ok(!D.canTransition("approve", { ...c, approverId: "x" }, apv));
  assert.ok(D.canTransition("approve", { ...c, approverId: "x" }, adm));
  assert.ok(!D.canTransition("pay", c, adm), "承認前に精算できない");
  assert.ok(!D.canTransition("pay", { ...c, status: "approved" }, adm), "支払予定を経ずに精算できない");
  assert.ok(D.canTransition("pay", { ...c, status: "scheduled" }, adm));
  assert.ok(!D.canTransition("pay", { ...c, status: "paid" }, adm), "二重精算できない");
  assert.ok(!D.canTransition("approve", { ...c, owner: "m" }, adm), "自己承認不可");
  assert.ok(D.canTransition("approve", { ...c, owner: "m" }, adm, { allowSelfApprove: true }));
  assert.ok(D.canTransition("withdraw", c, emp));
  assert.ok(!D.canTransition("approve", c, { ...adm, status: "disabled" }));
});
test("明細の検証", () => {
  const st = D.normalizeSettings({ receiptMin: 1 });
  const ok = { date: "2026-11-01", amount: 1000, category: "会議費", payee: "A", purpose: "打合せ", payMethod: "cash", receiptId: "r1", taxRate: "10" };
  assert.deepEqual(D.validateLine(ok, "expense", st, { today: "2026-11-26" }), {});
  assert.ok(D.validateLine({ ...ok, receiptId: null }, "expense", st).receipt);
  assert.ok(D.validateLine({ ...ok, date: "2026-12-01" }, "expense", st, { today: "2026-11-26" }).date);
  assert.ok(D.validateLine({ ...ok, invoiceNo: "T123" }, "expense", st).invoiceNo);
  const tr = { date: "2026-11-01", dates: ["2026-11-01"], fare: 210, amount: 420, from: "博多", to: "天神", mode: "train", trip: "round", purpose: "現場" };
  assert.deepEqual(D.validateLine(tr, "transport", st), {}, "電車は領収書なしで可");
  assert.ok(D.validateLine({ ...tr, mode: "taxi" }, "transport", st).receipt);
});
test("二重申請の検出", () => {
  const a = { id: "1", kind: "expense", status: "submitted", lines: [{ date: "2026-11-01", amount: 1000, payee: "A 商店" }] };
  const b = { id: "2", kind: "expense", status: "draft", lines: [{ date: "2026-11-01", amount: 1000, payee: "a商店" }] };
  assert.equal(D.findDuplicates(b, [a]).length, 1);
  assert.equal(D.findDuplicates(b, [{ ...a, status: "rejected" }]).length, 0);
});
test("CSV は数式を無効化", () => {
  assert.equal(D.csvCell("=SUM(A1)"), "'=SUM(A1)");
  assert.equal(D.csvCell('a,"b"'), '"a,""b"""');
});
test("交通費は運賃×往復×日数", () => {
  assert.equal(D.transportAmount({ fare: 230, trip: "round", dates: ["2026-11-02", "2026-11-03", "2026-11-04"] }), 1380);
  assert.equal(D.transportAmount({ fare: 230, trip: "oneway" }), 230);
  const st = D.normalizeSettings({});
  const l = { date: "2026-11-02", dates: ["2026-11-02","2026-11-03"], fare: 230, trip: "round", amount: 999, from: "a", to: "b", mode: "bus", purpose: "x" };
  assert.ok(D.validateLine(l, "transport", st).amount);
});
test("ZIP：日本語のファイル名と中身を正しく格納する", async () => {
  const { Zip, crc32 } = await import("../public/js/zip.js");
  assert.equal(crc32(new TextEncoder().encode("123456789")), 0xcbf43926);
  const z = new Zip();
  await z.add("はじめに.txt", "こんにちは");
  await z.add("領収書/2026-11-01_カフェ.jpg", new Uint8Array([0xff, 0xd8, 0xff, 1, 2, 3]));
  const buf = new Uint8Array(await z.toBlob().arrayBuffer());
  const { writeFileSync, mkdtempSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const { execFileSync } = await import("node:child_process");
  const dir = mkdtempSync(join(tmpdir(), "zip-"));
  writeFileSync(join(dir, "t.zip"), buf);
  const out = execFileSync("unzip", ["-t", join(dir, "t.zip")]).toString();
  assert.match(out, /No errors detected/);
  const py = "import zipfile,sys,json; z=zipfile.ZipFile(sys.argv[1]); print(json.dumps({'names': z.namelist(), 'text': z.read(z.namelist()[0]).decode('utf-8'), 'test': z.testzip()}))";
  const r = JSON.parse(execFileSync("python3", ["-c", py, join(dir, "t.zip")]).toString());
  assert.deepEqual(r.names, ["はじめに.txt", "領収書/2026-11-01_カフェ.jpg"]);
  assert.equal(r.text, "こんにちは");
  assert.equal(r.test, null);
});

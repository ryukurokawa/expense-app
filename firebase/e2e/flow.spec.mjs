/* 申請 → 承認 → 支払予定 → 精算完了 の一連の流れと、権限による表示の制御を確認する */
import { test, expect } from "@playwright/test";
import { fileURLToPath } from "node:url";
const PASS = "aperta-dev-2026"; // エミュレータ専用のテストアカウント（scripts/seed.mjs）
const RECEIPT = fileURLToPath(new URL("../public/icons/icon-192.png", import.meta.url));
const stamp = `E2E-${Date.now()}`;

async function login(page, email) {
  await page.goto("/");
  await page.getByLabel("メールアドレス").fill(email);
  await page.getByLabel("パスワード").fill(PASS);
  await page.getByRole("button", { name: "ログイン", exact: true }).click();
  await expect(page.locator(".shell")).toBeVisible();
}
async function logout(page) {
  await page.locator("#userChip").click();
  await page.getByRole("menuitem", { name: "ログアウト" }).click();
  await page.locator(".dialog [data-ok]").click();
  await expect(page.getByRole("heading", { name: "ログイン" })).toBeVisible();
}

test.describe.serial("経費精算の一連の流れ", () => {
  let claimUrl = "";

  test("一般従業員：経費を申請できる（明細2件・領収書あり）", async ({ page }) => {
    await login(page, "tanaka@aperta.test");
    await page.goto("/#/new");
    await page.locator("#l0-category").selectOption("会議費");
    await page.locator("#l0-amount").fill("3,300");
    await page.locator("#l0-payee").fill("カフェ 天神");
    await page.locator("#l0-purpose").fill(`打ち合わせ ${stamp}`);
    await page.locator("[data-rcfile='0']").nth(1).setInputFiles(RECEIPT);
    await expect(page.locator("[data-line='0'] [data-viewrc]")).toBeVisible();
    await page.locator("[data-add]").click();
    await page.locator("#l1-category").selectOption("消耗品費");
    await page.locator("#l1-amount").fill("1280");
    await page.locator("#l1-payee").fill("文具店");
    await page.locator("#l1-purpose").fill("会議用の筆記用具");
    await page.locator("[data-rcfile='1']").nth(1).setInputFiles(RECEIPT);
    await expect(page.locator("[data-line='1'] [data-viewrc]")).toBeVisible();
    await expect(page.locator("#sumTotal")).toHaveText("¥4,580");
    await page.locator("[data-submit]").click();
    const dup = page.locator(".dialog [data-ok]");
    if (await dup.isVisible().catch(() => false)) await dup.click();
    await expect(page).toHaveURL(/#\/claim\//);
    await expect(page.locator(".page-head .badge")).toHaveText("承認待ち");
    claimUrl = page.url().replace(/\?.*$/, "");
  });

  test("一般従業員：必須項目が空なら申請できない", async ({ page }) => {
    await login(page, "tanaka@aperta.test");
    await page.goto("/#/new");
    await page.locator("[data-submit]").click();
    await expect(page.locator(".field.invalid").first()).toBeVisible();
    await expect(page).toHaveURL(/#\/new/);
  });

  test("一般従業員：管理画面は表示されない", async ({ page }) => {
    await login(page, "tanaka@aperta.test");
    await page.goto("/#/dashboard");
    await expect(page.locator("#pageTitle")).toHaveText("ホーム");
    await expect(page.locator("#nav")).not.toContainText("従業員管理");
    await page.goto("/#/payments");
    await expect(page.locator("#pageTitle")).toHaveText("ホーム");
  });

  test("コメント：明細を指定して書き込み、承認担当者の一覧に件数と新着が出る", async ({ page }) => {
    await login(page, "tanaka@aperta.test");
    await page.goto(claimUrl);
    await page.locator("#cmtLine").selectOption({ index: 2 }); // 明細2
    await page.locator("#cmt").fill(`補足 ${stamp}`);
    await page.locator("#cmtSend").click();
    await expect(page.locator("#commentBox")).toContainText(`補足 ${stamp}`);
    await expect(page.locator("#commentBox")).toContainText("明細2");
    await page.locator("#cmt").fill("全体への補足");
    await page.locator("#cmtSend").click();
    await expect(page.locator("#commentBox")).toContainText("全体への補足");
    await logout(page);
    await login(page, "it.manager@aperta.test");
    await page.goto("/#/approvals");
    const row = page.locator("tr", { hasText: `打ち合わせ ${stamp}` });
    await expect(row).toContainText("2 新着");
    await page.goto(claimUrl);
    await expect(page.locator("#commentBox")).toContainText(`補足 ${stamp}`);
    await expect(page.locator("[data-lc]").nth(1)).toContainText("1");
    await page.goto("/#/approvals");
    await expect(page.locator("tr", { hasText: `打ち合わせ ${stamp}` })).not.toContainText("新着");
    await page.goto("/#/notifications");
    await expect(page.locator("#view")).toContainText("コメントしました");
  });

  test("承認担当者：承認待ちから承認できる", async ({ page }) => {
    await login(page, "it.manager@aperta.test");
    await page.goto("/#/approvals");
    await expect(page.locator("#view")).toContainText(`打ち合わせ ${stamp}`);
    await page.goto(claimUrl);
    await page.locator("[data-do=approve]").click();
    await expect(page.locator(".page-head .badge")).toHaveText("承認済み");
    await expect(page.locator("[data-do=schedule]")).toHaveCount(0); // 承認担当者は支払を扱えない
  });

  test("管理者：支払予定日を設定し、精算完了にできる。二重に精算できない", async ({ page }) => {
    await login(page, "keiri@aperta.test");
    await page.goto(claimUrl);
    await page.locator("[data-do=schedule]").click();
    await page.locator(".dialog [data-ok]").click();
    await expect(page.locator(".page-head .badge")).toHaveText("支払予定");
    await page.locator("[data-do=pay]").click();
    await page.locator(".dialog [name=payRef]").fill("E2E 振込");
    await page.locator(".dialog [data-ok]").click();
    await expect(page.locator(".page-head .badge")).toHaveText("精算済み");
    await expect(page.locator("[data-do=pay]")).toHaveCount(0);
    await expect(page.locator("#auditBox")).toContainText("精算完了");
  });

  test("一般従業員：精算完了の通知が届く", async ({ page }) => {
    await login(page, "tanaka@aperta.test");
    await page.goto("/#/notifications");
    await expect(page.locator("#view")).toContainText("精算が完了しました");
    await logout(page);
  });

  test("管理者：領収書を含むZIPバックアップを保存できる", async ({ page }) => {
    await login(page, "keiri@aperta.test");
    await page.goto("/#/settings");
    const [dl] = await Promise.all([page.waitForEvent("download"), page.locator("#backup").click()]);
    expect(dl.suggestedFilename()).toMatch(/^経費精算_バックアップ_\d{4}-\d{2}-\d{2}\.zip$/);
    const file = await dl.path();
    const { execFileSync } = await import("node:child_process");
    const py = "import zipfile,sys,json,csv,io; z=zipfile.ZipFile(sys.argv[1]); n=z.namelist(); rc=list(csv.reader(io.StringIO(z.read('領収書一覧.csv').decode('utf-8-sig')))); print(json.dumps({'bad': z.testzip(), 'n': n, 'rc': rc[1:]}))";
    const r = JSON.parse(execFileSync("python3", ["-c", py, file]).toString());
    expect(r.bad).toBeNull();
    for (const f of ["data.json", "申請明細一覧.csv", "監査ログ.csv", "領収書一覧.csv", "はじめにお読みください.txt"]) expect(r.n).toContain(f);
    expect(r.n.filter(x => x.startsWith("領収書/")).length).toBeGreaterThanOrEqual(2);
    expect(r.rc.length).toBeGreaterThanOrEqual(2);
    for (const row of r.rc) expect(row[10]).toBe("一致（改変なし）");
    await expect(page.locator("#bkStatus")).toContainText("保存しました");
  });

  test("会員登録：メール確認が済むまで使えず、確認後は管理者の承認待ちになる", async ({ page, request }) => {
    const email = `new-${Date.now()}@aperta.test`;
    await page.goto("/");
    await page.getByRole("button", { name: "はじめての方は会員登録" }).click();
    await page.getByLabel("氏名").fill("テスト 新入");
    await page.getByLabel("メールアドレス").fill(email);
    await page.getByLabel("パスワード", { exact: true }).fill(PASS);
    await page.getByLabel("パスワード（確認）").fill(PASS);
    await page.getByRole("button", { name: "登録する" }).click();
    await expect(page.getByRole("heading", { name: "メールアドレスを確認してください" })).toBeVisible();
    await page.getByRole("button", { name: "確認が済んだので続ける" }).click();
    await expect(page.locator(".alert.danger")).toContainText("まだ確認が済んでいません");
    // エミュレータに届いた確認メールのリンクを開く
    const codes = await (await request.get("http://127.0.0.1:9099/emulator/v1/projects/demo-aperta/oobCodes")).json();
    const link = codes.oobCodes.reverse().find(c => c.email === email && c.requestType === "VERIFY_EMAIL").oobLink;
    await request.get(link);
    await page.getByRole("button", { name: "確認が済んだので続ける" }).click();
    await expect(page.getByRole("heading", { name: "アカウントの承認待ちです" })).toBeVisible();
  });

  test("スマートフォン幅で横にはみ出さない", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await login(page, "keiri@aperta.test");
    for (const h of ["#/dashboard", "#/claims", "#/approvals", "#/payments", "#/analytics", "#/members", "#/settings", "#/new", "#/new/transport", "#/home"]) {
      await page.goto("/" + h);
      await page.waitForTimeout(300);
      const w = await page.evaluate(() => document.documentElement.scrollWidth);
      expect(w, h).toBeLessThanOrEqual(375);
    }
  });
});

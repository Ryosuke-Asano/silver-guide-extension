import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";

const ROOT = join(import.meta.dirname, "..", "..");
const MOVING_URL = "https://sakura-city.invalid/procedures/moving-in";

/** 承認CLIを、サーバーと同じDBに対して実行する（チーム担当者の操作に相当）。 */
function guideCli(...args: string[]): string {
  const tsxCli = createRequire(join(ROOT, "apps", "server", "package.json")).resolve("tsx/cli");
  return execFileSync(process.execPath, [tsxCli, join(ROOT, "apps", "server", "src", "cli", "guide.ts"), ...args], {
    cwd: ROOT,
    env: { ...process.env, DATABASE_PATH: process.env.E2E_DATABASE_PATH!, APP_ORIGIN: process.env.E2E_BASE_URL! },
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
}

const quick = (page: Page, name: string) => page.locator(".quick").getByRole("button", { name, exact: true });

async function say(page: Page, text: string) {
  await page.getByPlaceholder("メッセージを入力").fill(text);
  await page.getByRole("button", { name: "送る", exact: true }).click();
}

test("requester converts, shares, and the recipient reaches the L2 memo (mock path)", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await context.route("https://line.me/**", (route) => route.fulfill({ status: 200, body: "LINE share (stubbed in E2E)" }));

  // 1. 依頼者がURLを入れる → 確認待ち
  await page.goto("/");
  await page.getByLabel("手続きページのURL").fill(MOVING_URL);
  await page.getByRole("button", { name: "ガイドを作る" }).click();
  await expect(page.getByText("確認待ち", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "LINEで送る" })).toHaveCount(0);

  // 2. 担当者が CLI で承認する（依頼者の画面からは承認できない）
  const approved = guideCli("approve", "dev_sakura_moving", "1", "--by", "E2E担当", "--yes");
  const shareUrl = /ガイドURL: (\S+)/.exec(approved)?.[1];
  expect(shareUrl).toMatch(/\/p\/[2-9a-hjkmnp-z]{10}$/);

  // 3. 利用可能になり、依頼文とガイドURLを共有できる
  await page.getByRole("button", { name: "状況を更新する" }).click();
  await expect(page.getByText("利用できます", { exact: true })).toBeVisible();
  await expect(page.getByText("【開発用】これは架空の手続きです。").first()).toBeVisible();
  const shareText = page.getByTestId("share-text");
  await expect(shareText).toContainText("無理に今やらなくても大丈夫。");
  await page.getByLabel("理由（任意）").fill("来月引っ越すから");
  await expect(shareText).toContainText("理由：来月引っ越すから");
  await expect(shareText).toContainText(shareUrl!);

  const popupPromise = page.waitForEvent("popup");
  await page.getByRole("button", { name: "LINEで送る" }).click();
  const popup = await popupPromise;
  expect(decodeURIComponent(popup.url())).toContain(`https://line.me/R/share?text=`);
  expect(decodeURIComponent(popup.url())).toContain(shareUrl!);
  await popup.close();
  await expect(page.getByRole("status")).toContainText("ご自身で送ってください");

  await page.getByRole("button", { name: "文とリンクをコピー" }).click();
  await expect(page.getByRole("status")).toContainText("コピーしました");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain(shareUrl!);

  // 4. 受け取った本人がガイドページを開く（ここではまだ開始ではない）
  await page.goto(shareUrl!);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("引っ越してきたときの届け");
  await expect(page.getByText("行政の公式の窓口ではありません")).toBeVisible();
  await page.getByRole("link", { name: "開発用プレビューで試す" }).click();

  // 5. 開発用プレビューで会話し、L2メモまで進む
  await expect(page.getByText("開発用プレビューです。実際のLINEではありません。")).toBeVisible();
  await expect(page.getByText("始めますか？")).toBeVisible();
  await quick(page, "始める").click();
  await expect(page.getByText("新しい住所に、もう住み始めましたか？")).toBeVisible();
  await quick(page, "はい").click();
  await say(page, "2026年11月30日");
  await expect(page.getByText("「2026年11月30日」でよいですか？")).toBeVisible();
  await quick(page, "はい").click();
  await say(page, "さくら市中央1-2-3");
  await quick(page, "はい").click();
  await quick(page, "本人").click();
  await say(page, "2人");
  await quick(page, "はい").click();
  await quick(page, "いいえ").click();
  await expect(page.getByText("この内容でよいですか？")).toBeVisible();
  await quick(page, "はい").click();

  const memo = page.locator(".bubble.document");
  await expect(memo).toContainText("【窓口メモ】転入届（開発用・架空）");
  await expect(memo).toContainText("転出証明書");
  await expect(memo).toContainText("住み始めた日から14日以内に、市民課の窓口へ行きます。");
  await expect(memo).not.toContainText("委任状");
  await quick(page, "保存した").click();
  await page.getByText("記録されたイベント（開発用）").click();
  await expect(page.locator(".records")).toContainText("l0_started");
  await expect(page.locator(".records")).toContainText("memo_generated");
  await expect(page.locator(".records")).toContainText("l2_self_confirmed");
});

test("unsupported URLs are explained and nothing is published", async ({ page }) => {
  await page.goto("/");
  await page.getByLabel("手続きページのURL").fill("https://www.city.example.jp/procedure");
  await page.getByRole("button", { name: "ガイドを作る" }).click();
  await expect(page.getByText("対応していません", { exact: true })).toBeVisible();
  await expect(page.getByText("登録済みの限られた手続きページだけが使えます")).toBeVisible();
});

test("an unknown guide code does not reveal anything", async ({ request }) => {
  const res = await request.get("/p/zzzzzzzzzz");
  expect(res.status()).toBe(404);
  expect(await res.text()).toContain("ガイドが見つかりません");
});

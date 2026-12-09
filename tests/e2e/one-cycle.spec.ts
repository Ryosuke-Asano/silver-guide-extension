import { expect, test, type Page } from "@playwright/test";

const MOVING_URL = "https://sakura-city.invalid/procedures/moving-in";

const quick = (page: Page, name: string) => page.locator(".quick").getByRole("button", { name, exact: true });

async function say(page: Page, text: string) {
  await page.getByPlaceholder("メッセージを入力").fill(text);
  await page.getByRole("button", { name: "送る", exact: true }).click();
}

test("requester converts, the validated guide is published at once, and the recipient reaches the L2 memo (mock path)", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await context.route("https://line.me/**", (route) => route.fulfill({ status: 200, body: "LINE share (stubbed in E2E)" }));

  // 1. 依頼者がURLを入れる → 検査に通ったガイドは承認なしで公開され、すぐ利用できる（D-11）
  await page.goto("/");
  await page.getByLabel("手続きページのURL").fill(MOVING_URL);
  await page.getByRole("button", { name: "ガイドを作る" }).click();
  await expect(page.getByText("利用できます", { exact: true })).toBeVisible();
  const shareUrl = /https?:\/\/\S+\/p\/[2-9a-hjkmnp-z]{10}/.exec((await page.getByTestId("share-text").textContent()) ?? "")?.[0];
  expect(shareUrl).toBeDefined();

  // 2. 依頼文とガイドURLを共有できる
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

  // 3. 受け取った本人がガイドページを開く（ここではまだ開始ではない）
  await page.goto(shareUrl!);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("引っ越してきたときの届け");
  await expect(page.getByText("行政の公式の窓口ではありません")).toBeVisible();
  await page.getByRole("link", { name: "開発用プレビューで試す" }).click();

  // 4. 開発用プレビューで会話し、L2メモまで進む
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

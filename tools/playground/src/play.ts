/**
 * 開発用の会話シミュレーター。LINE の代わりにターミナルで Runtime を動かす。
 * 実 LINE での動作確認の証拠にはならない。
 *
 *   pnpm play            ガイドを選んで開始
 *   pnpm play moving     転入届（架空）
 *   pnpm play certificate 住民票の写し（架空）
 *
 * 番号を送るとボタンを押したことになり、それ以外は本人が送った文字として扱う。
 */
import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";
import { DEV_GUIDES } from "@silver-guide/fixtures";
import { contentHash, validateGuide } from "@silver-guide/schema";
import {
  startSession,
  step,
  type OutputIntent,
  type PinnedGuide,
  type QuickReply,
  type SessionState,
} from "@silver-guide/runtime";

const ALIASES: Record<string, string> = {
  moving: "dev_sakura_moving",
  certificate: "dev_sakura_certificate",
};

const dim = (s: string) => (stdout.isTTY ? `\x1b[2m${s}\x1b[0m` : s);
const bold = (s: string) => (stdout.isTTY ? `\x1b[1m${s}\x1b[0m` : s);

async function main(): Promise<void> {
  const rl = createInterface({ input: stdin, output: stdout, terminal: stdin.isTTY });
  const lines = rl[Symbol.asyncIterator]();
  const read = async (promptText: string): Promise<string | null> => {
    stdout.write(promptText);
    const next = await lines.next();
    if (next.done) return null;
    if (!stdin.isTTY) stdout.write(`${next.value}\n`);
    return next.value;
  };

  let fixture = DEV_GUIDES.find((f) => f.guide.guideId === (ALIASES[process.argv[2] ?? ""] ?? process.argv[2]));
  if (!fixture) {
    console.log("試すガイドを選んでください（どちらも開発用の架空の手続きです）：");
    DEV_GUIDES.forEach((f, i) => console.log(`  [${i + 1}] ${f.guide.title}`));
    const answer = await read("> ");
    fixture = DEV_GUIDES[Number(answer) - 1];
    if (!fixture) {
      console.log("終了します。");
      rl.close();
      return;
    }
  }

  const check = validateGuide(fixture.guide, { snapshots: fixture.snapshots });
  if (!check.publishable) {
    console.error("このガイドは公開検査に通りません：", check.findings);
    rl.close();
    process.exitCode = 1;
    return;
  }
  const pinned: PinnedGuide = { guide: fixture.guide, version: 1, contentHash: await contentHash(fixture.guide) };

  console.log(dim("— 開発用シミュレーター。番号でボタン、それ以外は文字として送ります。/q で終了 —\n"));
  const started = startSession(pinned, { sessionId: "playground", now: Date.now() });
  let state: SessionState = started.state;
  let buttons = render(started.outputs);

  for (;;) {
    const input = await read("\nあなた> ");
    if (input === null || input.trim() === "/q") break;
    const n = Number(input.trim());
    const button = Number.isInteger(n) && n >= 1 ? buttons[n - 1] : undefined;
    const event = button ? button.action : { type: "text" as const, text: input };
    if (button) console.log(dim(`（「${button.label}」を押しました）`));
    const r = step(pinned, state, event, { now: Date.now() });
    state = r.state;
    if (r.outcome !== "applied") console.log(dim(`[${r.outcome}: ${r.reason}]`));
    const next = render(r.outputs);
    if (next.length > 0 || r.outcome === "applied") buttons = next;
    if (state.status === "cancelled" || state.status === "expired" || state.status === "blocked") break;
  }
  console.log(dim("\n— 終了 —"));
  rl.close();
}

/** 出力を表示し、押せるボタンを返す。 */
function render(outputs: OutputIntent[]): QuickReply[] {
  let buttons: QuickReply[] = [];
  for (const o of outputs) {
    switch (o.kind) {
      case "message":
        console.log(`\n${bold("Silver Guide>")} ${o.text.replace(/\n/g, "\n  ")}`);
        if (o.quickReplies.length > 0) {
          buttons = o.quickReplies;
          console.log(buttons.map((b, i) => `  [${i + 1}] ${b.label}`).join("\n"));
        }
        break;
      case "document":
        console.log(`\n${"=".repeat(40)}\n${o.document.text}\n${"=".repeat(40)}`);
        break;
      case "record":
        console.log(dim(`  (記録: ${o.name})`));
        break;
    }
  }
  return buttons;
}

await main();

// スモークテスト: mock-llm を起動し、合成ペイロードを投げて下書きを検査する。
import { spawn } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";

const payload = {
  sourceId: "page_abc123",
  url: "https://www.example.lg.jp/x",
  sourceTitle: "利用者登録",
  page: {
    title: "利用者登録の手続",
    text: "利用者登録の手続です\n本人確認書類の写し（画像データ）\nマイナンバーの裏面は添付しないでください",
    forms: [
      {
        name: "main",
        fields: [
          { name: "applicant_name", control: "text", label: "氏名", rawLabel: "【必須】氏名", required: "yes", maxLength: 50, options: [], notes: [], parts: [], sensitive: false, initiallyHidden: false },
          { name: "pw", control: "password", label: "パスワード", rawLabel: "パスワード", required: "yes", maxLength: null, options: [], notes: [], parts: [], sensitive: true, initiallyHidden: false },
        ],
      },
    ],
  },
};

const child = spawn(process.execPath, ["scripts/mock-llm.mjs"], { env: { ...process.env, PORT: "8799" } });
child.stdout.on("data", (d) => process.stdout.write(`[mock] ${d}`));
child.stderr.on("data", (d) => process.stdout.write(`[mock-err] ${d}`));
try {
  await sleep(700);
  const res = await fetch("http://127.0.0.1:8799/chat/completions", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      model: "mock-local",
      messages: [
        { role: "system", content: "system" },
        { role: "user", content: JSON.stringify(payload) },
      ],
    }),
  });
  const data = await res.json();
  const draft = JSON.parse(data.choices[0].message.content);
  console.log("fields:", draft.fields.map((f) => `${f.id}(${f.input.type}${f.sensitive ? "?" : ""})`).join(", "));
  console.log("password問われていない:", !draft.fields.some((f) => f.id.includes("pw")));
  console.log("evidence:", JSON.stringify(draft.fields.map((f) => f.evidence[0].quote)));
  console.log("sourceId一致:", draft.fields.every((f) => f.evidence[0].sourceId === "page_abc123"));
} finally {
  child.kill();
}

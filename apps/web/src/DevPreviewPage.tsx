import { useEffect, useRef, useState, type FormEvent } from "react";
import type { ActionEvent, OutputIntent, QuickReply, SessionEvent } from "@silver-guide/runtime";

type Bubble =
  | { from: "bot"; text: string }
  | { from: "user"; text: string }
  | { from: "document"; title: string; text: string }
  | { from: "system"; text: string };

interface Reply {
  sessionId?: string;
  outputs: OutputIntent[];
  status: string;
}

async function post(path: string, body: unknown): Promise<Reply> {
  const res = await fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  if (res.status === 404) throw new Error("not_found");
  if (res.status === 410) throw new Error("withdrawn");
  if (!res.ok) throw new Error("error");
  return (await res.json()) as Reply;
}

/**
 * 開発用のLINE風プレビュー（D-07）。サーバーが DEV_PREVIEW=1 のときだけ動く。
 * 実際のLINEではなく、ここでの動作は実LINEの検証結果にならない。
 */
export function DevPreviewPage() {
  const code = new URLSearchParams(window.location.search).get("code") ?? "";
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [bubbles, setBubbles] = useState<Bubble[]>([]);
  const [buttons, setButtons] = useState<QuickReply[]>([]);
  const [text, setText] = useState("");
  const [records, setRecords] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [ended, setEnded] = useState(false);
  const bottom = useRef<HTMLDivElement | null>(null);

  const apply = (reply: Reply) => {
    const next: Bubble[] = [];
    let quick: QuickReply[] | null = null;
    for (const o of reply.outputs) {
      if (o.kind === "message") {
        next.push({ from: "bot", text: o.text });
        if (o.quickReplies.length > 0) quick = o.quickReplies;
      } else if (o.kind === "document") {
        next.push({ from: "document", title: o.document.kind === "l2_memo" ? "窓口メモ" : "確認が必要なことリスト", text: o.document.text });
      } else {
        setRecords((r) => [...r, o.name]);
      }
    }
    setBubbles((b) => [...b, ...next]);
    if (quick) setButtons(quick);
    else if (next.length > 0) setButtons([]);
    if (["cancelled", "expired", "blocked"].includes(reply.status)) setEnded(true);
  };

  useEffect(() => {
    if (!code) {
      setError("ガイドのコードがありません。ガイドページの「開発用プレビューで試す」から開いてください。");
      return;
    }
    post("/dev/api/preview/sessions", { code })
      .then((r) => {
        setSessionId(r.sessionId ?? null);
        apply(r);
      })
      .catch((e: Error) =>
        setError(
          e.message === "withdrawn"
            ? "このガイドは公開を終了しています。"
            : e.message === "not_found"
              ? "プレビューを始められません（ガイドが公開されていないか、開発用プレビューが無効です）。"
              : "通信できませんでした。",
        ),
      );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [code]);

  useEffect(() => {
    bottom.current?.scrollIntoView({ block: "end" });
  }, [bubbles]);

  const send = async (event: SessionEvent, label: string) => {
    if (!sessionId || ended) return;
    setBubbles((b) => [...b, { from: "user", text: label }]);
    try {
      apply(await post(`/dev/api/preview/sessions/${sessionId}/events`, { event }));
    } catch {
      setBubbles((b) => [...b, { from: "system", text: "送れませんでした。" }]);
    }
  };

  const tap = (b: QuickReply) => void send(b.action as ActionEvent, b.label);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const t = text.trim();
    if (!t) return;
    setText("");
    void send({ type: "text", text: t }, t);
  };

  return (
    <main className="page preview-page">
      <p className="fictional" role="note">
        開発用プレビューです。実際のLINEではありません。ここでの動作は、LINEでの確認の代わりになりません。
      </p>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <div className="chat" aria-live="polite">
        {bubbles.map((b, i) =>
          b.from === "document" ? (
            <figure key={i} className="bubble document">
              <figcaption>{b.title}</figcaption>
              <pre>{b.text}</pre>
            </figure>
          ) : (
            <p key={i} className={`bubble ${b.from}`}>
              {b.text}
            </p>
          ),
        )}
        <div ref={bottom} />
      </div>
      {!ended && sessionId && (
        <>
          <div className="quick" role="group" aria-label="ボタン">
            {buttons.map((b, i) => (
              <button key={`${i}-${b.label}`} type="button" onClick={() => tap(b)}>
                {b.label}
              </button>
            ))}
          </div>
          <form className="composer" onSubmit={submit}>
            <label htmlFor="preview-text" className="visually-hidden">
              メッセージ
            </label>
            <input id="preview-text" value={text} onChange={(e) => setText(e.target.value)} placeholder="メッセージを入力" maxLength={500} />
            <button type="submit">送る</button>
          </form>
        </>
      )}
      <details className="records">
        <summary>記録されたイベント（開発用）</summary>
        <p>{records.length ? records.join(" / ") : "まだありません"}</p>
      </details>
    </main>
  );
}

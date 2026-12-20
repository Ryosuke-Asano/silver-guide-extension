import { useEffect, useRef, useState, type FormEvent } from "react";
import { ApiError, getConversion, requestConversion, type ConversionView } from "./api.ts";
import { formatIsoDate, reasonText, STATUS_LABELS } from "./labels.ts";
import { nextPollDelay } from "./polling.ts";
import { SharePanel } from "./SharePanel.tsx";

const readConversionId = () => new URLSearchParams(window.location.search).get("c");

const rememberConversionId = (id: string | null) => {
  const url = new URL(window.location.href);
  if (id) url.searchParams.set("c", id);
  else url.searchParams.delete("c");
  window.history.replaceState(null, "", url);
};

/** 依頼者（家族）向けの画面：URLを入れて、確認済みのガイドを家族に送る。 */
export function RequesterPage() {
  const [url, setUrl] = useState("");
  const [view, setView] = useState<ConversionView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const timer = useRef<number | null>(null);
  const attempts = useRef(0);

  const load = async (id: string) => {
    try {
      setView(await getConversion(id));
      setError(null);
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) {
        rememberConversionId(null);
        setView(null);
        setError("前の依頼は表示できません（別のブラウザーか、期限切れです）。もう一度URLを入れてください。");
      } else {
        setError("通信できませんでした。少し待ってから、もう一度試してください。");
      }
    }
  };

  useEffect(() => {
    const id = readConversionId();
    if (id) void load(id);
  }, []);

  useEffect(() => {
    if (timer.current) window.clearTimeout(timer.current);
    const delay = view ? nextPollDelay(view.status, attempts.current) : null;
    if (view && delay !== null) {
      timer.current = window.setTimeout(() => {
        attempts.current += 1;
        void load(view.id);
      }, delay);
    }
    return () => {
      if (timer.current) window.clearTimeout(timer.current);
    };
  }, [view]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!url.trim()) return;
    setBusy(true);
    setError(null);
    try {
      attempts.current = 0;
      const created = await requestConversion(url.trim());
      rememberConversionId(created.id);
      setView(created);
    } catch (err) {
      setError(
        err instanceof ApiError && err.status === 429
          ? "続けて何度も送られました。少し時間をおいてから試してください。"
          : "送れませんでした。URLを確かめて、もう一度試してください。",
      );
    } finally {
      setBusy(false);
    }
  };

  const reset = () => {
    rememberConversionId(null);
    setView(null);
    setUrl("");
  };

  return (
    <main className="page">
      <header>
        <p className="brand">Silver Guide</p>
        <h1>手続きのガイドを作って、家族に送る</h1>
        <p className="lead">
          行政の手続きページのURLを貼り付けると、確認済みの会話ガイドを用意します。ガイドのリンクは、あなたのLINEから家族に送れます。
        </p>
      </header>

      {!view && (
        <form className="card" onSubmit={submit}>
          <label htmlFor="source-url">手続きページのURL</label>
          <input
            id="source-url"
            type="url"
            inputMode="url"
            placeholder="https://"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            required
            autoComplete="off"
          />
          <p className="hint">今は、登録済みの限られた手続きページだけに対応しています。</p>
          <button type="submit" className="primary" disabled={busy}>
            {busy ? "送っています…" : "ガイドを作る"}
          </button>
        </form>
      )}

      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}

      {view && (
        <section className="card" aria-live="polite">
          <p className={`status status-${view.status}`}>{STATUS_LABELS[view.status].title}</p>
          <p>
            {view.status === "unsupported" || view.status === "failed"
              ? reasonText(view.reason)
              : STATUS_LABELS[view.status].detail}
          </p>
          {view.status === "awaiting_review" && (
            <button type="button" onClick={() => void load(view.id)}>
              状況を更新する
            </button>
          )}
          {view.guide && view.status === "available" && <GuideCard view={view} />}
          <p>
            <button type="button" className="link" onClick={reset}>
              別のURLで作る
            </button>
          </p>
        </section>
      )}

      {view?.status === "available" && view.guide && view.shareUrl && (
        <SharePanel guide={view.guide} shareUrl={view.shareUrl} />
      )}
    </main>
  );
}

function GuideCard({ view }: { view: ConversionView }) {
  const g = view.guide!;
  return (
    <div className="guide">
      {g.fictional && <p className="fictional">【開発用】これは架空の手続きです。実際の手続きには使えません。</p>}
      <h2>{g.plainTitle}</h2>
      <p className="muted">正式な名前：{g.title}</p>
      <p>{g.summary}</p>
      <p className="muted">
        出典：
        <a href={g.source.url} rel="noopener noreferrer" target="_blank">
          {g.source.title}
        </a>
        （{formatIsoDate(g.source.checkedOn)}に確認・ガイドの版 {g.version}）
      </p>
    </div>
  );
}

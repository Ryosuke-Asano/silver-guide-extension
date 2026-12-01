import { useEffect, useState } from "react";
import { sendEvent, type GuideSummary } from "./api.ts";
import { buildShareText, defaultMessage, lineShareUrl } from "./share.ts";

/**
 * 家族への依頼。送る相手を選んで送るのは依頼者自身で、自動送信はしない。
 * 共有画面を開いた・コピーしたことは記録するが、送信できたとは記録しない。
 */
export function SharePanel({ guide, shareUrl }: { guide: GuideSummary; shareUrl: string }) {
  const [message, setMessage] = useState(() => defaultMessage(guide.plainTitle));
  const [reason, setReason] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const text = buildShareText({ message, reason, plainTitle: guide.plainTitle, url: shareUrl });

  useEffect(() => {
    sendEvent("share_screen_viewed", guide.code);
  }, [guide.code]);

  const openLine = () => {
    sendEvent("line_share_opened", guide.code);
    window.open(lineShareUrl(text), "_blank", "noopener,noreferrer");
    setNotice("LINEの共有画面を開きました。送る相手を選んで、ご自身で送ってください。");
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      sendEvent("link_copied", guide.code);
      setNotice("文とリンクをコピーしました。LINEのトークに貼り付けて送ってください。");
    } catch {
      setNotice("コピーできませんでした。下の文を長押しして選び、コピーしてください。");
    }
  };

  return (
    <section className="card" aria-labelledby="share-heading">
      <h2 id="share-heading">家族に送る</h2>
      <p className="muted">
        相手が始めるかどうかは、相手が決めます。相手の答えや進み具合は、あなたには届きません。
      </p>

      <label htmlFor="share-message">メッセージ（自由に書きかえられます）</label>
      <textarea id="share-message" rows={4} value={message} onChange={(e) => setMessage(e.target.value)} />

      <label htmlFor="share-reason">理由（任意）</label>
      <input
        id="share-reason"
        type="text"
        placeholder="例：来月引っ越すから"
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        maxLength={100}
      />

      <p className="label">送る文</p>
      <pre className="preview" data-testid="share-text">
        {text}
      </pre>

      <div className="actions">
        <button type="button" className="primary line" onClick={openLine}>
          LINEで送る
        </button>
        <button type="button" onClick={() => void copy()}>
          文とリンクをコピー
        </button>
      </div>
      {notice && (
        <p className="notice" role="status">
          {notice}
        </p>
      )}
      <p className="hint">パソコンでは、コピーしてLINEに貼り付けてください。</p>
    </section>
  );
}

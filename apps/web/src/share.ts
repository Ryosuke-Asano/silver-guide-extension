/** 依頼文の組み立て。依頼者は送る前に自由に編集できる（D-07）。 */

export const defaultMessage = (plainTitle: string): string =>
  `${plainTitle.replace(/（開発用・架空）$/, "")}の手続きが必要かもしれないので、確認してみてね。LINEで必要なものを一緒に確認できるよ。無理に今やらなくても大丈夫。`;

export interface ShareInput {
  message: string;
  /** 任意の理由。空なら入れない。 */
  reason: string;
  plainTitle: string;
  url: string;
}

/** 送る本文。回答や個人情報は含めず、手続き名とガイドURLだけを付ける。 */
export function buildShareText(input: ShareInput): string {
  const parts = [input.message.trim()];
  const reason = input.reason.trim();
  if (reason) parts.push(`理由：${reason}`);
  parts.push(`［${input.plainTitle}］`, input.url);
  return parts.filter((p) => p.length > 0).join("\n");
}

/** LINE の共有画面を開くURL。相手を選んで送るのは依頼者自身（自動送信しない）。 */
export const lineShareUrl = (text: string): string => `https://line.me/R/share?text=${encodeURIComponent(text)}`;

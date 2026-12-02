import type { ConversionStatus } from "./api.ts";

export const STATUS_LABELS: Record<ConversionStatus, { title: string; detail: string }> = {
  processing: { title: "処理中", detail: "ページの内容を読み取っています。" },
  awaiting_review: {
    title: "確認待ち",
    detail: "チームが原文と照らし合わせて確認しています。確認が終わるまで、共有はできません。",
  },
  available: { title: "利用できます", detail: "確認済みのガイドです。家族に送ることができます。" },
  unsupported: { title: "対応していません", detail: "" },
  failed: { title: "作れませんでした", detail: "" },
  withdrawn: { title: "公開を終了しました", detail: "内容を確かめ直しているため、今は共有できません。" },
};

const REASONS: Record<string, string> = {
  not_allowed: "このページには、まだ対応していません。今は登録済みの限られた手続きページだけが使えます。",
  invalid_url: "URLの形が正しくないようです。行政のページのアドレス（https:// で始まるもの）を貼り付けてください。",
  not_https: "https:// で始まるアドレスだけ使えます。",
  credentials: "このURLは使えません。ページのアドレスだけを貼り付けてください。",
  port: "このURLは使えません。ページのアドレスだけを貼り付けてください。",
  too_long: "URLが長すぎます。ページのアドレスだけを貼り付けてください。",
  no_fixture: "このページは、まだガイドにできません。",
  compiler_not_configured: "このページは、まだガイドにできません。",
  temporary_failure: "うまく処理できませんでした。時間をおいて、もう一度試してください。",
  compiler_error: "うまく処理できませんでした。時間をおいて、もう一度試してください。",
  not_approved: "確認の結果、このページのガイドは公開できませんでした。",
  invalid_candidate: "このページからは、ガイドを作れませんでした。",
  source_mismatch: "このページからは、ガイドを作れませんでした。",
};

export const reasonText = (reason: string | null): string =>
  (reason && REASONS[reason]) || "このページからは、ガイドを作れませんでした。";

export const formatIsoDate = (iso: string): string => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  return m ? `${Number(m[1])}年${Number(m[2])}月${Number(m[3])}日` : iso;
};

import type { ConversionStatus } from "./api.ts";

/**
 * 変換の状態を次に確認しに行くまでの時間（ミリ秒）。null は確認しない（結果が出ている）。
 * 処理中は最初の約3秒を短い間隔で確認し、長引いたら間隔を広げてサーバーへの負担を抑える。
 */
export function nextPollDelay(status: ConversionStatus, attempt: number): number | null {
  switch (status) {
    case "processing":
      return attempt < 10 ? 300 : 1500;
    case "awaiting_review":
      return 5000;
    default:
      return null;
  }
}

export type ConversionStatus = "processing" | "awaiting_review" | "available" | "unsupported" | "failed" | "withdrawn";

export interface GuideSummary {
  code: string;
  guideId: string;
  version: number;
  title: string;
  plainTitle: string;
  summary: string;
  fictional: boolean;
  source: { title: string; url: string; checkedOn: string };
}

export interface ConversionView {
  id: string;
  status: ConversionStatus;
  reason: string | null;
  retryable: boolean;
  guide: GuideSummary | null;
  shareUrl?: string | null;
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
  ) {
    super(code);
  }
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, { credentials: "same-origin", ...init });
  const body = (await res.json().catch(() => ({}))) as { error?: string };
  if (!res.ok) throw new ApiError(res.status, body.error ?? "error");
  return body as T;
}

export const requestConversion = (url: string) =>
  call<ConversionView>("/api/conversions", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ url }),
  });

export const getConversion = (id: string) => call<ConversionView>(`/api/conversions/${encodeURIComponent(id)}`);

export type ClientEvent = "share_screen_viewed" | "link_copied" | "line_share_opened";

/** 計測は失敗しても画面の操作を止めない。 */
export function sendEvent(name: ClientEvent, code: string): void {
  void fetch("/api/events", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name, code }),
    keepalive: true,
  }).catch(() => undefined);
}

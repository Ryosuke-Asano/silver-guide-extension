import { lookup as dnsLookup, type LookupAddress } from "node:dns";
import https from "node:https";
import { BlockList, isIP } from "node:net";
import { normalizeSourceUrl } from "./url.ts";

/**
 * 許可したページだけを安全に取得する（引き継ぎ資料 §8.3）。
 * - 許可リストにある https のURLだけ。転送先も毎回、正規化して許可リストで確かめる
 * - 実際に接続する IP アドレスを検査し、内部・予約済みのアドレスへは接続しない（DNSの差し替え対策）
 * - 全体の時間、受信サイズ、転送回数に上限を設ける
 * - 同じホストに限り Cookie を保持する。最初の応答で Cookie が発行されたら、同じURLを1回だけ取り直す
 *   （セッションがないとトップページへ戻すサイトがあるため。横浜市立図書館のフォームで確認）
 * - HTML 以外は受け付けない。文字コードは応答ヘッダーか <meta> から判定する
 */

export type FetchFailure =
  | "invalid_url"
  | "not_allowed"
  | "redirect_not_allowed"
  | "too_many_redirects"
  | "blocked_address"
  | "dns_failed"
  | "timeout"
  | "too_large"
  | "http_error"
  | "not_html"
  | "network_error";

export type FetchResult =
  | {
      ok: true;
      requestedUrl: string;
      finalUrl: string;
      status: number;
      contentType: string;
      charset: string;
      html: string;
      bytes: number;
      /** 実際に送ったリクエストの数（転送・取り直しを含む）。 */
      requests: number;
      fetchedAt: string;
    }
  | { ok: false; reason: FetchFailure; status?: number };

export interface RawResponse {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: Uint8Array;
}

/** 通信部分。テストでは差し替える。上限を超えたら TransportError("too_large") を投げる。 */
export type Transport = (
  url: URL,
  options: { headers: Record<string, string>; maxBytes: number; signal: AbortSignal },
) => Promise<RawResponse>;

export class TransportError extends Error {
  constructor(readonly reason: FetchFailure) {
    super(reason);
  }
}

export interface FetchPolicy {
  /** 正規化済みURLが許可されているか。 */
  allow: (normalizedUrl: string) => boolean;
  maxBytes?: number;
  timeoutMs?: number;
  maxRedirects?: number;
  userAgent?: string;
  transport?: Transport;
  now?: () => Date;
}

const DEFAULTS = {
  maxBytes: 2 * 1024 * 1024,
  timeoutMs: 20_000,
  maxRedirects: 3,
  userAgent: "SilverGuide/0.1 (+procedure guide preparation; contact via project maintainers)",
};

export async function safeFetch(rawUrl: string, policy: FetchPolicy): Promise<FetchResult> {
  const normalized = normalizeSourceUrl(rawUrl);
  if (!normalized.ok) return { ok: false, reason: "invalid_url" };
  if (!policy.allow(normalized.url)) return { ok: false, reason: "not_allowed" };

  const transport = policy.transport ?? httpsTransport;
  const maxBytes = policy.maxBytes ?? DEFAULTS.maxBytes;
  const maxRedirects = policy.maxRedirects ?? DEFAULTS.maxRedirects;
  const signal = AbortSignal.timeout(policy.timeoutMs ?? DEFAULTS.timeoutMs);
  const cookies = new Map<string, Map<string, string>>(); // host → name → value

  let url = new URL(normalized.url);
  let redirects = 0;
  let requests = 0;
  let revisited = false;

  for (;;) {
    const literal = isIP(url.hostname.replace(/^\[|\]$/g, ""));
    if (literal !== 0 && isBlockedAddress(url.hostname.replace(/^\[|\]$/g, ""))) {
      return { ok: false, reason: "blocked_address" };
    }
    const jar = cookies.get(url.host);
    const headers: Record<string, string> = {
      "user-agent": policy.userAgent ?? DEFAULTS.userAgent,
      accept: "text/html,application/xhtml+xml",
      "accept-language": "ja,en;q=0.5",
      ...(jar && jar.size > 0 ? { cookie: [...jar].map(([k, v]) => `${k}=${v}`).join("; ") } : {}),
    };

    let res: RawResponse;
    try {
      requests += 1;
      res = await transport(url, { headers, maxBytes, signal });
    } catch (error) {
      if (error instanceof TransportError) return { ok: false, reason: error.reason };
      if (signal.aborted) return { ok: false, reason: "timeout" };
      return { ok: false, reason: "network_error" };
    }

    const setCookies = asArray(res.headers["set-cookie"]);
    if (setCookies.length > 0) {
      const target = cookies.get(url.host) ?? new Map<string, string>();
      for (const c of setCookies) {
        const pair = /^\s*([^=;\s]+)=([^;]*)/.exec(c);
        if (pair) target.set(pair[1]!, pair[2]!);
      }
      cookies.set(url.host, target);
    }

    if ([301, 302, 303, 307, 308].includes(res.status)) {
      const location = asArray(res.headers.location)[0];
      if (!location) return { ok: false, reason: "http_error", status: res.status };
      if (redirects >= maxRedirects) return { ok: false, reason: "too_many_redirects" };
      const next = normalizeSourceUrl(new URL(location, url).toString());
      if (!next.ok || !policy.allow(next.url)) return { ok: false, reason: "redirect_not_allowed" };
      redirects += 1;
      url = new URL(next.url);
      continue;
    }
    if (res.status < 200 || res.status > 299) return { ok: false, reason: "http_error", status: res.status };

    // セッションの Cookie が初めて発行された応答は、その Cookie を付けて1回だけ取り直す。
    if (setCookies.length > 0 && !revisited) {
      revisited = true;
      continue;
    }

    const contentType = asArray(res.headers["content-type"])[0] ?? "";
    if (!/^(text\/html|application\/xhtml\+xml)\b/i.test(contentType)) return { ok: false, reason: "not_html" };
    const charset = detectCharset(contentType, res.body);
    let html: string;
    try {
      html = new TextDecoder(charset).decode(res.body);
    } catch {
      html = new TextDecoder("utf-8").decode(res.body);
    }
    return {
      ok: true,
      requestedUrl: normalized.url,
      finalUrl: url.toString(),
      status: res.status,
      contentType,
      charset,
      html,
      bytes: res.body.byteLength,
      requests,
      fetchedAt: (policy.now ?? (() => new Date()))().toISOString(),
    };
  }
}

const asArray = (v: string | string[] | undefined): string[] => (v === undefined ? [] : Array.isArray(v) ? v : [v]);

const CHARSET_ALIASES: Record<string, string> = {
  "utf-8": "utf-8",
  utf8: "utf-8",
  shift_jis: "shift_jis",
  "shift-jis": "shift_jis",
  sjis: "shift_jis",
  "windows-31j": "shift_jis",
  "x-sjis": "shift_jis",
  "euc-jp": "euc-jp",
  eucjp: "euc-jp",
  "iso-2022-jp": "iso-2022-jp",
};

/** 文字コード：応答ヘッダー → 先頭の <meta charset> / http-equiv → UTF-8 の順。 */
export function detectCharset(contentType: string, body: Uint8Array): string {
  const fromHeader = /charset\s*=\s*"?([\w-]+)/i.exec(contentType)?.[1];
  const head = new TextDecoder("latin1").decode(body.subarray(0, 4096));
  const fromMeta =
    /<meta\s+charset\s*=\s*["']?([\w-]+)/i.exec(head)?.[1] ??
    /<meta[^>]+content\s*=\s*["'][^"']*charset\s*=\s*([\w-]+)/i.exec(head)?.[1];
  const label = (fromHeader ?? fromMeta ?? "utf-8").toLowerCase();
  return CHARSET_ALIASES[label] ?? "utf-8";
}

// --- 接続先アドレスの検査 ------------------------------------------------------

const blocked = new BlockList();
for (const [net, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
] as const) {
  blocked.addSubnet(net, prefix, "ipv4");
}
for (const [net, prefix] of [
  ["::", 128],
  ["::1", 128],
  ["64:ff9b::", 96],
  ["100::", 64],
  ["2001:db8::", 32],
  ["fc00::", 7],
  ["fe80::", 10],
  ["ff00::", 8],
] as const) {
  blocked.addSubnet(net, prefix, "ipv6");
}

/** 内部・予約済み・特殊用途のアドレスなら true（IPv4射影のIPv6も中のIPv4で判定）。 */
export function isBlockedAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return blocked.check(address, "ipv4");
  if (family === 6) {
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address);
    if (mapped) return blocked.check(mapped[1]!, "ipv4");
    return blocked.check(address, "ipv6");
  }
  return true;
}

type LookupFn = (
  hostname: string,
  options: { all: true },
  callback: (err: NodeJS.ErrnoException | null, addresses: LookupAddress[]) => void,
) => void;

/** DNS の解決結果をすべて検査し、一つでも内部アドレスがあれば接続しない。 */
export function createSafeLookup(resolve: LookupFn = dnsLookup as unknown as LookupFn) {
  return (
    hostname: string,
    options: { all?: boolean } | number | undefined,
    callback: (err: NodeJS.ErrnoException | null, address?: string | LookupAddress[], family?: number) => void,
  ): void => {
    resolve(hostname, { all: true }, (err, addresses) => {
      if (err) return callback(err);
      if (addresses.length === 0 || addresses.some((a) => isBlockedAddress(a.address))) {
        const e = new Error(`blocked address for ${hostname}`) as NodeJS.ErrnoException;
        e.code = "EBLOCKED";
        return callback(e);
      }
      if (typeof options === "object" && options?.all) return callback(null, addresses);
      callback(null, addresses[0]!.address, addresses[0]!.family);
    });
  };
}

/** 本番の通信。接続時の DNS 解決を createSafeLookup で検査し、受信サイズを数えて上限で打ち切る。 */
export const httpsTransport: Transport = (url, { headers, maxBytes, signal }) =>
  new Promise((resolvePromise, reject) => {
    if (url.protocol !== "https:") return reject(new TransportError("not_allowed"));
    const req = https.request(
      url,
      { method: "GET", headers, lookup: createSafeLookup() as never, signal, agent: false },
      (res) => {
        const chunks: Buffer[] = [];
        let size = 0;
        const declared = Number(res.headers["content-length"] ?? 0);
        if (declared > maxBytes) {
          res.destroy();
          return reject(new TransportError("too_large"));
        }
        res.on("data", (chunk: Buffer) => {
          size += chunk.length;
          if (size > maxBytes) {
            res.destroy();
            reject(new TransportError("too_large"));
            return;
          }
          chunks.push(chunk);
        });
        res.on("end", () =>
          resolvePromise({ status: res.statusCode ?? 0, headers: res.headers, body: new Uint8Array(Buffer.concat(chunks)) }),
        );
        res.on("error", () => reject(new TransportError("network_error")));
      },
    );
    req.on("error", (err: NodeJS.ErrnoException) => {
      if (err.code === "EBLOCKED") reject(new TransportError("blocked_address"));
      else if (err.code === "ENOTFOUND" || err.code === "EAI_AGAIN") reject(new TransportError("dns_failed"));
      else if (signal.aborted || err.name === "AbortError") reject(new TransportError("timeout"));
      else reject(new TransportError("network_error"));
    });
    req.end();
  });

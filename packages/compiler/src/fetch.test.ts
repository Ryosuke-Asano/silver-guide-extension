import { describe, expect, it } from "vitest";
import {
  createSafeLookup,
  detectCharset,
  isBlockedAddress,
  safeFetch,
  TransportError,
  type RawResponse,
  type Transport,
} from "./fetch.ts";

const PAGE = "https://library.example.jp/form.do";
const allowOnly = (...urls: string[]) => (u: string) => urls.includes(u);
const html = (body: string, headers: Record<string, string | string[]> = {}, status = 200): RawResponse => ({
  status,
  headers: { "content-type": "text/html;charset=UTF-8", ...headers },
  body: new TextEncoder().encode(body),
});

/** 呼ばれたURLとCookieを記録し、順に応答を返す偽の通信。 */
function fakeTransport(responses: Array<RawResponse | Error>) {
  const calls: Array<{ url: string; cookie: string | undefined }> = [];
  const transport: Transport = async (url, { headers }) => {
    calls.push({ url: url.toString(), cookie: headers.cookie });
    const next = responses.shift();
    if (!next) throw new Error("no more responses");
    if (next instanceof Error) throw next;
    return next;
  };
  return { transport, calls };
}

describe("safeFetch", () => {
  it("fetches an allowed HTML page", async () => {
    const { transport, calls } = fakeTransport([html("<title>申請</title>")]);
    const r = await safeFetch(PAGE, { allow: allowOnly(PAGE), transport, now: () => new Date("2026-12-09T00:00:00Z") });
    expect(r).toMatchObject({ ok: true, finalUrl: PAGE, html: "<title>申請</title>", requests: 1, fetchedAt: "2026-12-09T00:00:00.000Z" });
    expect(calls).toHaveLength(1);
  });

  it("refuses URLs that are not on the allowlist without any request", async () => {
    const { transport, calls } = fakeTransport([]);
    expect(await safeFetch("https://evil.example/", { allow: allowOnly(PAGE), transport })).toEqual({ ok: false, reason: "not_allowed" });
    expect(await safeFetch("http://library.example.jp/form.do", { allow: () => true, transport })).toEqual({ ok: false, reason: "invalid_url" });
    expect(calls).toEqual([]);
  });

  it("refetches once with the session cookie when the first response sets one", async () => {
    const { transport, calls } = fakeTransport([
      html("<title>トップメニュー</title>", { "set-cookie": ["JSESSIONID=abc; Path=/; Secure; HttpOnly", "SRV=s1; path=/"] }),
      html("<title>利用者情報仮登録</title>"),
    ]);
    const r = await safeFetch(PAGE, { allow: allowOnly(PAGE), transport });
    expect(r).toMatchObject({ ok: true, html: "<title>利用者情報仮登録</title>", requests: 2 });
    expect(calls.map((c) => c.cookie)).toEqual([undefined, "JSESSIONID=abc; SRV=s1"]);
  });

  it("does not loop when every response sets a cookie", async () => {
    const { transport } = fakeTransport([
      html("first", { "set-cookie": "A=1" }),
      html("second", { "set-cookie": "A=2" }),
    ]);
    expect(await safeFetch(PAGE, { allow: allowOnly(PAGE), transport })).toMatchObject({ ok: true, html: "second", requests: 2 });
  });

  it("follows redirects only to allowed URLs", async () => {
    const next = "https://library.example.jp/form2.do";
    const ok = fakeTransport([{ status: 302, headers: { location: "/form2.do" }, body: new Uint8Array() }, html("ok")]);
    expect(await safeFetch(PAGE, { allow: allowOnly(PAGE, next), transport: ok.transport })).toMatchObject({ ok: true, finalUrl: next });

    const bad = fakeTransport([{ status: 302, headers: { location: "http://169.254.169.254/latest/meta-data" }, body: new Uint8Array() }]);
    expect(await safeFetch(PAGE, { allow: allowOnly(PAGE), transport: bad.transport })).toEqual({ ok: false, reason: "redirect_not_allowed" });
    expect(bad.calls).toHaveLength(1);
  });

  it("stops after too many redirects", async () => {
    const loop = { status: 302, headers: { location: PAGE }, body: new Uint8Array() };
    const { transport } = fakeTransport([loop, loop, loop, loop, loop]);
    expect(await safeFetch(PAGE, { allow: allowOnly(PAGE), transport, maxRedirects: 3 })).toEqual({ ok: false, reason: "too_many_redirects" });
  });

  it("rejects non-HTML responses, HTTP errors and transport failures", async () => {
    const pdf = fakeTransport([{ status: 200, headers: { "content-type": "application/pdf" }, body: new Uint8Array([37]) }]);
    expect(await safeFetch(PAGE, { allow: allowOnly(PAGE), transport: pdf.transport })).toEqual({ ok: false, reason: "not_html" });
    const missing = fakeTransport([html("x", {}, 404)]);
    expect(await safeFetch(PAGE, { allow: allowOnly(PAGE), transport: missing.transport })).toEqual({ ok: false, reason: "http_error", status: 404 });
    const big = fakeTransport([new TransportError("too_large")]);
    expect(await safeFetch(PAGE, { allow: allowOnly(PAGE), transport: big.transport })).toEqual({ ok: false, reason: "too_large" });
    const blockedDns = fakeTransport([new TransportError("blocked_address")]);
    expect(await safeFetch(PAGE, { allow: allowOnly(PAGE), transport: blockedDns.transport })).toEqual({ ok: false, reason: "blocked_address" });
  });

  it("refuses IP literal hosts in internal ranges even if allowlisted", async () => {
    const internal = "https://10.0.0.5/admin";
    const { transport, calls } = fakeTransport([]);
    expect(await safeFetch(internal, { allow: allowOnly(internal), transport })).toEqual({ ok: false, reason: "blocked_address" });
    expect(calls).toEqual([]);
  });

  it("decodes Shift_JIS pages", async () => {
    // 「あ」= 0x82 0xA0（Shift_JIS）
    const body = new Uint8Array([...new TextEncoder().encode("<p>"), 0x82, 0xa0, ...new TextEncoder().encode("</p>")]);
    const { transport } = fakeTransport([{ status: 200, headers: { "content-type": "text/html; charset=Shift_JIS" }, body }]);
    expect(await safeFetch(PAGE, { allow: allowOnly(PAGE), transport })).toMatchObject({ ok: true, charset: "shift_jis", html: "<p>あ</p>" });
  });
});

describe("detectCharset", () => {
  const enc = (s: string) => new TextEncoder().encode(s);
  it("prefers the header, then meta tags, then UTF-8", () => {
    expect(detectCharset("text/html; charset=EUC-JP", enc("<meta charset=utf-8>"))).toBe("euc-jp");
    expect(detectCharset("text/html", enc('<meta charset="Shift_JIS">'))).toBe("shift_jis");
    expect(detectCharset("text/html", enc('<meta http-equiv="Content-Type" content="text/html; charset=windows-31j">'))).toBe("shift_jis");
    expect(detectCharset("text/html", enc("<p>no charset</p>"))).toBe("utf-8");
    expect(detectCharset("text/html; charset=klingon", enc(""))).toBe("utf-8");
  });
});

describe("address checks", () => {
  it.each([
    "127.0.0.1",
    "10.1.2.3",
    "172.16.0.1",
    "192.168.1.1",
    "169.254.169.254",
    "100.64.0.1",
    "0.0.0.0",
    "::1",
    "fe80::1",
    "fd00::1",
    "::ffff:127.0.0.1",
    "::ffff:10.0.0.1",
    "not-an-ip",
  ])("blocks %s", (a) => {
    expect(isBlockedAddress(a)).toBe(true);
  });

  it.each(["8.8.8.8", "133.242.0.1", "2404:6800:4004:80c::2004"])("allows public %s", (a) => {
    expect(isBlockedAddress(a)).toBe(false);
  });

  it("rejects a DNS answer that includes an internal address", async () => {
    const lookup = createSafeLookup((_h, _o, cb) =>
      cb(null, [
        { address: "93.184.216.34", family: 4 },
        { address: "127.0.0.1", family: 4 },
      ]),
    );
    const err = await new Promise<NodeJS.ErrnoException | null>((resolve) => lookup("rebind.example", {}, (e) => resolve(e)));
    expect(err?.code).toBe("EBLOCKED");
  });

  it("passes through a public DNS answer", async () => {
    const lookup = createSafeLookup((_h, _o, cb) => cb(null, [{ address: "93.184.216.34", family: 4 }]));
    const got = await new Promise<unknown[]>((resolve) => lookup("ok.example", {}, (e, a, f) => resolve([e, a, f])));
    expect(got).toEqual([null, "93.184.216.34", 4]);
  });
});

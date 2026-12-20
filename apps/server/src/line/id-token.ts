/**
 * LIFF から送られた ID トークンを LINE に検証させ、本人の user ID を得る。
 * クライアントが申告する user ID やプロフィールは信用しない（引き継ぎ資料 §11.3）。
 * Messaging API と LINE Login のチャネルが同じプロバイダーなら、ここで得る user ID は Bot 側と一致する。
 */
export type IdTokenVerifier = (idToken: string) => Promise<{ userId: string } | null>;

const VERIFY_ENDPOINT = "https://api.line.me/oauth2/v2.1/verify";

export function createIdTokenVerifier(options: { channelId: string; fetch?: typeof fetch; now?: () => number }): IdTokenVerifier {
  const doFetch = options.fetch ?? fetch;
  const now = options.now ?? Date.now;
  return async (idToken) => {
    if (idToken.length === 0 || idToken.length > 4096) return null;
    try {
      const res = await doFetch(VERIFY_ENDPOINT, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ id_token: idToken, client_id: options.channelId }).toString(),
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) return null;
      const claims = (await res.json()) as { iss?: unknown; sub?: unknown; aud?: unknown; exp?: unknown };
      if (claims.iss !== "https://access.line.me") return null;
      if (claims.aud !== options.channelId) return null;
      if (typeof claims.exp !== "number" || claims.exp * 1000 <= now()) return null;
      if (typeof claims.sub !== "string" || claims.sub.length === 0) return null;
      return { userId: claims.sub };
    } catch {
      return null;
    }
  };
}

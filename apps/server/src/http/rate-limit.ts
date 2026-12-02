/** 固定ウィンドウの簡易な回数制限（単一プロセス・メモリ上）。 */
export class RateLimiter {
  private readonly hits = new Map<string, { start: number; count: number }>();

  constructor(
    private readonly limit: number,
    private readonly windowMs: number,
    private readonly now: () => number,
  ) {}

  /** 許可されれば true。超えた場合は false。 */
  take(key: string): boolean {
    const t = this.now();
    const entry = this.hits.get(key);
    if (!entry || t - entry.start >= this.windowMs) {
      this.hits.set(key, { start: t, count: 1 });
      if (this.hits.size > 10_000) this.prune(t);
      return true;
    }
    if (entry.count >= this.limit) return false;
    entry.count += 1;
    return true;
  }

  private prune(t: number): void {
    for (const [key, entry] of this.hits) if (t - entry.start >= this.windowMs) this.hits.delete(key);
  }
}

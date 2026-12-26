/** A token bucket per key: short bursts are fine, sustained flooding is not. */
export class RateLimiter {
  private buckets = new Map<string, { tokens: number; at: number }>();
  private readonly perSecond: number;
  private readonly burst: number;
  private readonly now: () => number;
  constructor(perSecond: number, burst: number, now: () => number = Date.now) {
    this.perSecond = perSecond;
    this.burst = burst;
    this.now = now;
  }
  allow(key: string): boolean {
    const at = this.now();
    if (this.buckets.size > 5_000) this.sweep(at);
    const b = this.buckets.get(key) ?? { tokens: this.burst, at };
    b.tokens = Math.min(this.burst, b.tokens + ((at - b.at) / 1000) * this.perSecond);
    b.at = at;
    this.buckets.set(key, b);
    if (b.tokens < 1) return false;
    b.tokens -= 1;
    return true;
  }
  private sweep(at: number): void {
    const full = (this.burst / this.perSecond) * 1000;
    for (const [key, b] of this.buckets) if (at - b.at > full) this.buckets.delete(key);
  }
}

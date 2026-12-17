export interface SlidingWindowLimiterOptions {
  windowMs: number;
  maxAttempts: number;
  now?: () => number;
}

export class SlidingWindowLimiter {
  private readonly windowMs: number;
  private readonly maxAttempts: number;
  private readonly now: () => number;
  private readonly entries = new Map<string, number[]>();

  constructor(options: SlidingWindowLimiterOptions) {
    if (!Number.isInteger(options.windowMs) || options.windowMs <= 0) {
      throw new RangeError('限流窗口必须为正整数毫秒');
    }
    if (!Number.isInteger(options.maxAttempts) || options.maxAttempts <= 0) {
      throw new RangeError('限流次数必须为正整数');
    }
    this.windowMs = options.windowMs;
    this.maxAttempts = options.maxAttempts;
    this.now = options.now ?? (() => Date.now());
  }

  private prune(key: string): number[] {
    const now = this.now();
    const cutoff = now - this.windowMs;
    const list = (this.entries.get(key) ?? []).filter((timestamp) => timestamp > cutoff);
    if (list.length === 0) {
      this.entries.delete(key);
    } else {
      this.entries.set(key, list);
    }
    return list;
  }

  isBlocked(key: string): boolean {
    return this.prune(key).length >= this.maxAttempts;
  }

  record(key: string): void {
    const list = this.prune(key);
    list.push(this.now());
    this.entries.set(key, list);
  }

  /** 记录一次尝试；若已达到上限返回 false（调用方应视为被限流）。 */
  consume(key: string): boolean {
    if (this.isBlocked(key)) return false;
    this.record(key);
    return true;
  }

  reset(key: string): void {
    this.entries.delete(key);
  }

  clear(): void {
    this.entries.clear();
  }
}

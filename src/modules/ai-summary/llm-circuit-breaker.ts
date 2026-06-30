import { logger } from "../../config/logger";

/**
 * Classic 3-state Circuit Breaker for LLM API calls.
 *
 * States:
 *   CLOSED    → Normal operation. Requests pass through.
 *   OPEN      → LLM is considered down. All calls fast-fail to fallback immediately.
 *   HALF_OPEN → Recovery probe. One call is allowed through to test if LLM recovered.
 *
 * Transitions:
 *   CLOSED  → OPEN      : failureCount >= failureThreshold
 *   OPEN    → HALF_OPEN : recoveryTimeoutMs elapsed since last opening
 *   HALF_OPEN → CLOSED  : probe call succeeds (reset failure count)
 *   HALF_OPEN → OPEN    : probe call fails (re-open, reset timer)
 */
export enum CircuitState {
  CLOSED = "CLOSED",
  OPEN = "OPEN",
  HALF_OPEN = "HALF_OPEN",
}

export class LlmCircuitBreaker {
  private state: CircuitState = CircuitState.CLOSED;
  private failureCount = 0;
  private lastOpenedAt: number | null = null;

  constructor(
    /** Number of consecutive failures required to open the circuit */
    private readonly failureThreshold = 5,
    /** Time (ms) to wait in OPEN before probing recovery */
    private readonly recoveryTimeoutMs = 30_000
  ) {}

  // ─── Public API ───────────────────────────────────────────────────────────

  /**
   * Execute `fn` through the circuit breaker.
   *
   * @param fn      The LLM API call to attempt.
   * @param fallback Called immediately when the circuit is OPEN (no LLM call made).
   * @returns The result of `fn` on success, or the result of `fallback` when circuit is OPEN.
   * @throws  Re-throws the error from `fn` if the circuit is CLOSED/HALF_OPEN and `fn` fails.
   */
  async execute<T>(fn: () => Promise<T>, fallback: () => T | Promise<T>): Promise<T> {
    if (this.state === CircuitState.OPEN) {
      const elapsed = Date.now() - (this.lastOpenedAt ?? 0);
      if (elapsed >= this.recoveryTimeoutMs) {
        logger.info("[Circuit Breaker] Recovery timeout elapsed. Transitioning OPEN → HALF_OPEN.");
        this.state = CircuitState.HALF_OPEN;
      } else {
        const remainingSec = ((this.recoveryTimeoutMs - elapsed) / 1000).toFixed(1);
        logger.warn(
          `[Circuit Breaker] OPEN — fast-failing to fallback. Recovery in ${remainingSec}s.`
        );
        return fallback();
      }
    }

    try {
      const result = await fn();
      this.onSuccess();
      return result;
    } catch (err) {
      this.onFailure(err);
      throw err;
    }
  }

  getState(): CircuitState { return this.state; }
  getFailureCount(): number { return this.failureCount; }

  /** Force-reset (useful for testing) */
  reset(): void {
    this.state = CircuitState.CLOSED;
    this.failureCount = 0;
    this.lastOpenedAt = null;
  }

  // ─── Internal Transitions ─────────────────────────────────────────────────

  private onSuccess(): void {
    if (this.state === CircuitState.HALF_OPEN) {
      logger.info("[Circuit Breaker] Probe succeeded. Transitioning HALF_OPEN → CLOSED.");
      this.state = CircuitState.CLOSED;
    }
    this.failureCount = 0;
  }

  private onFailure(err: unknown): void {
    this.failureCount++;

    if (this.state === CircuitState.HALF_OPEN) {
      logger.error("[Circuit Breaker] Probe failed. Re-opening circuit (HALF_OPEN → OPEN).");
      this.state = CircuitState.OPEN;
      this.lastOpenedAt = Date.now();
      return;
    }

    logger.warn(
      `[Circuit Breaker] Failure ${this.failureCount}/${this.failureThreshold}. Error: ${String(err)}`
    );

    if (this.failureCount >= this.failureThreshold) {
      logger.error(
        `[Circuit Breaker] Threshold reached. Transitioning CLOSED → OPEN.`
      );
      this.state = CircuitState.OPEN;
      this.lastOpenedAt = Date.now();
    }
  }
}

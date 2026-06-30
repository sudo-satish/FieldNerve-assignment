import { redisClient } from "../../config/redis";
import { AppDataSource } from "../../config/db";
import { AiSummaryEvent } from "./ai-summary-event.entity";
import { AiSummaryQueueService, AiSummaryQueueJob } from "./ai-summary-queue.service";
import { RecommendationJob } from "../work-requirements/recommendation-job.entity";
import { LlmCircuitBreaker } from "./llm-circuit-breaker";
import { logger } from "../../config/logger";

/**
 * AI Summary Worker
 *
 * Consumes jobs from the priority-based Redis queue:
 *   CRITICAL → HIGH → MEDIUM → LOW (checked in that order per loop tick)
 *
 * On each job:
 *  1. Idempotency gate — skip if already COMPLETED
 *  2. Mark PROCESSING
 *  3. Call mockLlmCall() through a LlmCircuitBreaker
 *     - Circuit CLOSED/HALF_OPEN → attempt LLM call; retry/DLQ on failure
 *     - Circuit OPEN             → fallback: skip summary, mark job COMPLETED immediately
 *  4. On LLM success → atomic transaction marks AiSummaryEvent + RecommendationJob COMPLETED
 *  5. On error → exponential backoff retry or DLQ after max attempts
 */
export class AiSummaryWorker {
  private queueService = new AiSummaryQueueService();
  private maxAttempts = 3;
  private running = false;
  private loopPromise: Promise<void> | null = null;

  /**
   * Shared circuit breaker instance for all LLM calls within this worker.
   * Thresholds: open after 5 consecutive failures, probe after 30s.
   * Override in tests via (worker as any).circuitBreaker.reset()
   */
  private circuitBreaker = new LlmCircuitBreaker(5, 30_000);

  // ─── Lifecycle ────────────────────────────────────────────────────────────

  start(): void {
    if (this.running) return;
    this.running = true;
    this.queueService.startScheduler();
    this.loopPromise = this.workLoop();
    logger.info("[AI-Summary] Worker started");
  }

  async stop(): Promise<void> {
    if (!this.running) return;
    this.running = false;
    this.queueService.stopScheduler();
    if (this.loopPromise) {
      await this.loopPromise;
    }
    logger.info("[AI-Summary] Worker stopped");
  }

  // ─── Main Loop ────────────────────────────────────────────────────────────

  private async workLoop(): Promise<void> {
    while (this.running) {
      try {
        // Poll priority queues in strict descending priority order
        let jobStr = await redisClient.rpop("queue:ai-summary:CRITICAL");
        if (!jobStr) jobStr = await redisClient.rpop("queue:ai-summary:HIGH");
        if (!jobStr) jobStr = await redisClient.rpop("queue:ai-summary:MEDIUM");
        if (!jobStr) jobStr = await redisClient.rpop("queue:ai-summary:LOW");

        if (!jobStr) {
          // Back-off when queue is empty — avoids hot CPU spin
          await new Promise((resolve) => setTimeout(resolve, 100));
          continue;
        }

        const queueJob = JSON.parse(jobStr) as AiSummaryQueueJob;
        logger.info(
          `[AI-Summary] Picked up event ${queueJob.eventId} (priority: ${queueJob.priority}, attempt: ${queueJob.attempt})`
        );

        await this.processEvent(queueJob);
      } catch (err) {
        logger.error("[AI-Summary] Unexpected error in work loop:", err);
        await new Promise((resolve) => setTimeout(resolve, 500));
      }
    }
  }

  // ─── Event Processor ──────────────────────────────────────────────────────

  private async processEvent(queueJob: AiSummaryQueueJob): Promise<void> {
    const eventRepo = AppDataSource.getRepository(AiSummaryEvent);

    // 1. Load event from DB
    const event = await eventRepo.findOneBy({ id: queueJob.eventId });
    if (!event) {
      logger.warn(`[AI-Summary] Event ${queueJob.eventId} not found in DB. Skipping.`);
      return;
    }

    // 2. Idempotency gate — skip if already finished
    if (event.status === "COMPLETED" || event.status === "FAILED") {
      logger.info(
        `[AI-Summary] Event ${event.id} already ${event.status}. Skipping (idempotency gate).`
      );
      return;
    }

    // 3. Increment attempt counter and mark PROCESSING
    event.attempts = (event.attempts || 0) + 1;
    event.status = "PROCESSING";
    await eventRepo.save(event);

    try {
      // 4. Call the LLM through the circuit breaker.
      //    - When CLOSED/HALF_OPEN: attempts the real (mocked) LLM call.
      //    - When OPEN: fast-fails to circuitOpenFallback() — no retry queued,
      //      job is marked COMPLETED immediately so clients aren't blocked.
      let summary: string | null = null;
      summary = await this.circuitBreaker.execute(
        () => this.mockLlmCall(event),
        async () => {
          await this.circuitOpenFallback(event, eventRepo);
          return null; // signal: fallback handled completion
        }
      );

      // If fallback ran (circuit was OPEN), processEvent is done.
      if (summary === null) return;

      // 5. Atomically: mark AiSummaryEvent COMPLETED + mark RecommendationJob COMPLETED.
      //    Both succeed or both roll back — the rec job only reaches COMPLETED once
      //    the AI summary is fully done. This closes the pipeline status lifecycle:
      //    PENDING → PROCESSING → SUMMARIZING → COMPLETED
      await AppDataSource.transaction(async (manager) => {
        event.status = "COMPLETED";
        event.payload = { ...(event.payload || {}), summary };
        event.error = undefined;
        await manager.save(AiSummaryEvent, event);

        const recJob = await manager.findOneBy(RecommendationJob, { id: event.recommendationJobId });
        if (recJob && recJob.status === "SUMMARIZING") {
          recJob.status = "COMPLETED";
          await manager.save(RecommendationJob, recJob);
          logger.info(`[AI-Summary] RecommendationJob ${recJob.id} marked COMPLETED after AI summary.`);
        }
      });

      logger.info(
        `[AI-Summary] Event ${event.id} completed. Summary: "${summary.slice(0, 80)}..."`
      );
    } catch (error: any) {
      logger.error(`[AI-Summary] Error processing event ${event.id}:`, error);

      if (event.attempts < this.maxAttempts) {
        // Retry with exponential backoff + jitter
        event.status = "PENDING";
        event.error = error.message || String(error);
        await eventRepo.save(event);

        await this.queueService.enqueueDelayed(
          event.id,
          event.workRequirementId,
          event.priority,
          event.attempts
        );
        logger.warn(
          `[AI-Summary] Event ${event.id} scheduled for retry (attempt ${event.attempts}/${this.maxAttempts})`
        );
      } else {
        // Max attempts exceeded → DLQ
        const errMsg = `Max attempts (${this.maxAttempts}) exceeded. Last error: ${error.message || String(error)}`;
        event.status = "FAILED";
        event.error = errMsg;
        await eventRepo.save(event);

        await this.queueService.enqueueDeadLetter(
          event.id,
          event.workRequirementId,
          event.attempts,
          errMsg
        );

        // The vendor recommendations are still valid — mark the RecommendationJob
        // COMPLETED so it doesn't stay stuck in SUMMARIZING forever.
        const recJob = await AppDataSource.getRepository(RecommendationJob).findOneBy({
          id: event.recommendationJobId,
        });
        if (recJob && recJob.status === "SUMMARIZING") {
          recJob.status = "COMPLETED";
          recJob.error = "AI summary failed permanently. Vendor recommendations are still available.";
          await AppDataSource.getRepository(RecommendationJob).save(recJob);
          logger.warn(`[AI-Summary] RecommendationJob ${recJob.id} marked COMPLETED (AI summary failed, DLQ).`);
        }

        logger.error(
          `[AI-Summary] Event ${event.id} failed permanently. Moved to DLQ.`
        );
      }
    }
  }

  // ─── Circuit-Open Fallback ─────────────────────────────────────────────────

  /**
   * Called when the circuit breaker is OPEN (LLM service considered down).
   *
   * Graceful degradation: skip AI summary entirely and mark the pipeline as
   * complete so clients are not blocked waiting for an unavailable service.
   *
   * The AiSummaryEvent is marked COMPLETED with a note, and the
   * RecommendationJob transitions from SUMMARIZING → COMPLETED so the
   * vendor recommendation data remains accessible.
   */
  private async circuitOpenFallback(
    event: AiSummaryEvent,
    eventRepo: ReturnType<typeof AppDataSource.getRepository<AiSummaryEvent>>
  ): Promise<void> {
    const fallbackSummary = "[Skipped] AI summarization unavailable — LLM circuit breaker is OPEN. Vendor recommendations are still accessible.";

    await AppDataSource.transaction(async (manager) => {
      event.status = "COMPLETED";
      event.payload = { ...(event.payload || {}), summary: fallbackSummary, circuitOpen: true };
      event.error = "Circuit breaker OPEN: LLM service unavailable at processing time.";
      await manager.save(AiSummaryEvent, event);

      const recJob = await manager.findOneBy(RecommendationJob, { id: event.recommendationJobId });
      if (recJob && recJob.status === "SUMMARIZING") {
        recJob.status = "COMPLETED";
        recJob.error = "AI summary skipped — LLM circuit breaker was OPEN. Vendor recommendations available.";
        await manager.save(RecommendationJob, recJob);
        logger.warn(`[AI-Summary] RecommendationJob ${recJob.id} marked COMPLETED via circuit-open fallback.`);
      }
    });

    logger.warn(`[AI-Summary] Event ${event.id} completed via circuit-open fallback (no LLM summary).`);
  }

  // ─── Mock LLM Call ────────────────────────────────────────────────────────

  /**
   * MOCK: Simulates an LLM (OpenAI / Gemini) summarisation call.
   *
   * Replace this method body with a real API call, e.g.:
   *   const response = await openai.chat.completions.create({ ... });
   *   return response.choices[0].message.content;
   *
   * The mock intentionally has a 150ms sleep to simulate network latency.
   * Set MOCK_LLM_FAIL_RATE env var (0.0–1.0) to simulate flaky LLM behaviour
   * and exercise the circuit breaker in development.
   */
  private async mockLlmCall(event: AiSummaryEvent): Promise<string> {
    const resultCount = event.payload?.results?.length ?? 0;
    const topVendor = event.payload?.results?.[0]?.vendorName ?? "N/A";

    // Simulate async LLM network latency
    await new Promise((resolve) => setTimeout(resolve, 150));

    // Configurable failure injection — exercises the circuit breaker in dev/staging.
    // Set MOCK_LLM_FAIL_RATE=0.8 to fail 80% of calls and watch the circuit open.
    const failRate = parseFloat(process.env.MOCK_LLM_FAIL_RATE ?? "0");
    if (failRate > 0 && Math.random() < failRate) {
      throw new Error(`[Mock LLM] Simulated failure (MOCK_LLM_FAIL_RATE=${failRate})`);
    }

    const summary = [
      `[LLM] Summary for Work Requirement #${event.workRequirementId}.`,
      `Analysed ${resultCount} vendor recommendation(s).`,
      `Top recommended vendor: ${topVendor}.`,
      `Recommendation job: ${event.recommendationJobId}.`,
      `Generated at: ${new Date().toISOString()}.`,
    ].join(" ");

    logger.info(`[LLM] Generated summary for event ${event.id} (${resultCount} vendors)`);
    return summary;
  }
}

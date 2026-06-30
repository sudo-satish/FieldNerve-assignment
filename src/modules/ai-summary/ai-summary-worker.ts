import { redisClient } from "../../config/redis";
import { AppDataSource } from "../../config/db";
import { AiSummaryEvent } from "./ai-summary-event.entity";
import { AiSummaryQueueService, AiSummaryQueueJob } from "./ai-summary-queue.service";
import { RecommendationJob } from "../work-requirements/recommendation-job.entity";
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
 *  3. Run dummyAiProcessor (placeholder for real OpenAI/Gemini call)
 *  4. Mark COMPLETED, store summary in payload
 *  5. On error → exponential backoff retry or DLQ after max attempts
 */
export class AiSummaryWorker {
  private queueService = new AiSummaryQueueService();
  private maxAttempts = 3;
  private running = false;
  private loopPromise: Promise<void> | null = null;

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
      // 4. Run AI processor (dummy stub)
      const summary = await this.dummyAiProcessor(event);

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

  // ─── Dummy AI Processor ───────────────────────────────────────────────────

  /**
   * STUB: Simulates an AI summarisation call.
   *
   * Replace this method body with a real API call, e.g.:
   *   const response = await openai.chat.completions.create({ ... });
   *   return response.choices[0].message.content;
   *
   * The method intentionally has a 100ms sleep to simulate network latency.
   */
  private async dummyAiProcessor(event: AiSummaryEvent): Promise<string> {
    const resultCount = event.payload?.results?.length ?? 0;
    const topVendor = event.payload?.results?.[0]?.vendorName ?? "N/A";

    // Simulate async AI call latency
    await new Promise((resolve) => setTimeout(resolve, 100));

    const summary = [
      `[AI-STUB] Summary for Work Requirement #${event.workRequirementId}.`,
      `Analysed ${resultCount} vendor recommendation(s).`,
      `Top recommended vendor: ${topVendor}.`,
      `Recommendation job: ${event.recommendationJobId}.`,
      `Generated at: ${new Date().toISOString()}.`,
      `TODO: Replace dummyAiProcessor() with a real OpenAI/Gemini API call.`,
    ].join(" ");

    logger.info(`[AI-STUB] Generated summary for event ${event.id} (${resultCount} vendors)`);
    return summary;
  }
}

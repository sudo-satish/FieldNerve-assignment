import { AppDataSource } from "../../config/db";
import { AiSummaryEvent } from "./ai-summary-event.entity";
import { AiSummaryQueueService } from "./ai-summary-queue.service";
import { logger } from "../../config/logger";

/**
 * Outbox Publisher for AI Summarization.
 *
 * Called by the Recommendation Worker immediately after a job is marked COMPLETED.
 *
 * Dual-write strategy:
 *   1. INSERT AiSummaryEvent row (status=PENDING) — durable record in Postgres.
 *   2. RPUSH to the appropriate Redis priority queue — for immediate consumption.
 *
 * If the Redis write fails, the DB row stays PENDING and reconcileStuckEvents()
 * in AiSummaryQueueService will rescue it during the next scheduler tick.
 */
export class AiSummaryOutboxPublisher {
  private static queueService = new AiSummaryQueueService();

  static async publish(
    workRequirementId: number,
    recommendationJobId: string,
    priority: string,
    results: any[]
  ): Promise<AiSummaryEvent> {
    const eventRepo = AppDataSource.getRepository(AiSummaryEvent);

    // 1. Persist outbox event row
    const event = eventRepo.create({
      workRequirementId,
      recommendationJobId,
      priority,
      status: "PENDING",
      attempts: 0,
      payload: { results },
    });
    const savedEvent = await eventRepo.save(event);
    logger.info(
      `[AI-Summary] Outbox event ${savedEvent.id} created for job ${recommendationJobId} (priority: ${priority})`
    );

    // 2. Enqueue to Redis priority list (best-effort; reconciler handles failures)
    try {
      await this.queueService.enqueue(savedEvent.id, workRequirementId, priority);
    } catch (redisErr) {
      logger.warn(
        `[AI-Summary] Redis enqueue failed for event ${savedEvent.id}. Reconciler will recover.`,
        redisErr
      );
    }

    return savedEvent;
  }
}

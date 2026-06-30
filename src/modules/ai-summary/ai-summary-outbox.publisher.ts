import { AppDataSource } from "../../config/db";
import { AiSummaryEvent } from "./ai-summary-event.entity";
import { AiSummaryQueueService } from "./ai-summary-queue.service";
import { logger } from "../../config/logger";
import { EntityManager } from "typeorm";

/**
 * Outbox Publisher for AI Summarization.
 *
 * Two usage modes:
 *
 * 1. Transactional (preferred) — caller opens an AppDataSource.transaction(),
 *    calls createEventInTransaction(manager, ...) inside it, then after the
 *    transaction commits calls enqueueToRedis(eventId, ...) best-effort.
 *    This gives atomic dual-write: job COMPLETED + outbox INSERT in one txn.
 *
 * 2. Standalone — publish(...) does a standalone INSERT + Redis push.
 *    Use only when no enclosing transaction is needed.
 */
export class AiSummaryOutboxPublisher {
  private static queueService = new AiSummaryQueueService();

  /**
   * Create an AiSummaryEvent row using the provided EntityManager.
   * Must be called INSIDE an AppDataSource.transaction() block.
   * Caller is responsible for calling enqueueToRedis() after the transaction commits.
   */
  static async createEventInTransaction(
    manager: EntityManager,
    workRequirementId: number,
    recommendationJobId: string,
    priority: string,
    results: any[]
  ): Promise<AiSummaryEvent> {
    const event = manager.create(AiSummaryEvent, {
      workRequirementId,
      recommendationJobId,
      priority,
      status: "PENDING",
      attempts: 0,
      payload: { results },
    });
    const saved = await manager.save(AiSummaryEvent, event);
    logger.info(
      `[AI-Summary] Outbox event ${saved.id} created in transaction for job ${recommendationJobId} (priority: ${priority})`
    );
    return saved;
  }

  /**
   * Push the already-persisted event to its Redis priority list.
   * Call this AFTER the enclosing transaction has committed.
   * Failures are tolerated — reconcileStuckEvents() will recover PENDING rows.
   */
  static async enqueueToRedis(
    eventId: string,
    workRequirementId: number,
    priority: string
  ): Promise<void> {
    try {
      await this.queueService.enqueue(eventId, workRequirementId, priority);
    } catch (err) {
      logger.warn(
        `[AI-Summary] Redis enqueue failed for event ${eventId}. Reconciler will recover.`,
        err
      );
    }
  }

  /**
   * Standalone publish (no enclosing transaction).
   * Inserts the event row then pushes to Redis best-effort.
   */
  static async publish(
    workRequirementId: number,
    recommendationJobId: string,
    priority: string,
    results: any[]
  ): Promise<AiSummaryEvent> {
    const eventRepo = AppDataSource.getRepository(AiSummaryEvent);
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
    await this.enqueueToRedis(savedEvent.id, workRequirementId, priority);
    return savedEvent;
  }
}


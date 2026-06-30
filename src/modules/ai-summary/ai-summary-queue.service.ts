import { redisClient } from "../../config/redis";
import { logger } from "../../config/logger";
import { AppDataSource } from "../../config/db";
import { AiSummaryEvent } from "./ai-summary-event.entity";
import { WorkRequirement } from "../work-requirements/work-requirement.entity";
import { LessThan } from "typeorm";

export interface AiSummaryQueueJob {
  eventId: string;
  workRequirementId: number;
  priority: string;
  attempt: number;
}

export class AiSummaryQueueService {
  private delayedKey = "queue:ai-summary:delayed";
  private dlqKey = "queue:ai-summary:dlq";
  private baseDelayMs = 1000; // 1 second
  private maxDelayMs = 30000; // 30 seconds
  private pollInterval: NodeJS.Timeout | null = null;
  private lastReconciliationTime = 0;
  public stuckEventTimeoutMs = 5 * 60 * 1000; // 5 minutes
  private maxAttempts = 3;

  // ─── Key Routing ──────────────────────────────────────────────────────────

  getQueueKey(priority: string): string {
    const p = (priority || "MEDIUM").toUpperCase();
    return `queue:ai-summary:${p}`;
  }

  // ─── Enqueue ──────────────────────────────────────────────────────────────

  async enqueue(
    eventId: string,
    workRequirementId: number,
    priority: string,
    attempt = 0
  ): Promise<void> {
    const job: AiSummaryQueueJob = { eventId, workRequirementId, priority, attempt };
    const queueKey = this.getQueueKey(priority);
    await redisClient.rpush(queueKey, JSON.stringify(job));
    logger.info(`[AI-Summary] Enqueued event ${eventId} to ${queueKey} (attempt ${attempt})`);
  }

  // ─── Delayed (Retry with Exponential Backoff + Jitter) ────────────────────

  async enqueueDelayed(
    eventId: string,
    workRequirementId: number,
    priority: string,
    attempt: number
  ): Promise<number> {
    const job: AiSummaryQueueJob = { eventId, workRequirementId, priority, attempt };

    // delay = min(30s, 1s * 2^attempt)  +  jitter(0..delay)
    const delay = Math.min(this.maxDelayMs, this.baseDelayMs * Math.pow(2, attempt));
    const jitter = Math.random() * delay;
    const runAt = Date.now() + delay + jitter;

    await redisClient.zadd(this.delayedKey, runAt, JSON.stringify(job));
    logger.info(
      `[AI-Summary] Scheduled delayed retry for event ${eventId} in ${((delay + jitter) / 1000).toFixed(2)}s (attempt ${attempt})`
    );
    return runAt;
  }

  // ─── Dead Letter Queue ────────────────────────────────────────────────────

  async enqueueDeadLetter(
    eventId: string,
    workRequirementId: number,
    attempt: number,
    error: string
  ): Promise<void> {
    const deadLetterJob = {
      eventId,
      workRequirementId,
      attempt,
      error,
      deadLetteredAt: new Date().toISOString(),
    };
    await redisClient.rpush(this.dlqKey, JSON.stringify(deadLetterJob));
    logger.warn(`[AI-Summary] Event ${eventId} moved to DLQ after ${attempt} attempts: ${error}`);
  }

  // ─── Scheduler: promote delayed → active & reconcile stuck ───────────────

  async pollDelayedJobs(): Promise<void> {
    try {
      const now = Date.now();

      // Promote ready delayed jobs to their priority list
      const readyJobs = await redisClient.zrangebyscore(this.delayedKey, 0, now);
      for (const jobStr of readyJobs) {
        const removed = await redisClient.zrem(this.delayedKey, jobStr);
        if (removed > 0) {
          const job = JSON.parse(jobStr) as AiSummaryQueueJob;
          const queueKey = this.getQueueKey(job.priority);
          await redisClient.rpush(queueKey, jobStr);
          logger.info(`[AI-Summary] Promoted delayed event ${job.eventId} → ${queueKey}`);
        }
      }

      // Stuck event reconciliation every 30 seconds
      if (now - this.lastReconciliationTime > 30000) {
        this.lastReconciliationTime = now;
        await this.reconcileStuckEvents();
      }
    } catch (err) {
      logger.error("[AI-Summary] Failed to poll delayed jobs:", err);
    }
  }

  async reconcileStuckEvents(): Promise<void> {
    try {
      const eventRepo = AppDataSource.getRepository(AiSummaryEvent);
      const cutoffTime = new Date(Date.now() - this.stuckEventTimeoutMs);

      const stuckEvents = await eventRepo.find({
        where: {
          status: "PROCESSING",
          updatedAt: LessThan(cutoffTime),
        },
      });

      if (stuckEvents.length === 0) return;

      logger.info(`[AI-Summary] Reconciler: Found ${stuckEvents.length} stuck PROCESSING events.`);

      const reqRepo = AppDataSource.getRepository(WorkRequirement);
      for (const event of stuckEvents) {
        if (event.attempts < this.maxAttempts) {
          const req = await reqRepo.findOneBy({ id: event.workRequirementId });
          const priority = req ? req.priority : event.priority;

          logger.warn(
            `[AI-Summary] Reconciler: Event ${event.id} stuck. Re-enqueuing (attempts: ${event.attempts}/${this.maxAttempts})`
          );
          event.status = "PENDING";
          await eventRepo.save(event);
          await this.enqueue(event.id, event.workRequirementId, priority, event.attempts);
        } else {
          const errMsg = `Event stuck in PROCESSING and exceeded max attempts (${this.maxAttempts}).`;
          logger.error(`[AI-Summary] Reconciler: Event ${event.id} exceeded max attempts. Moving to DLQ.`);
          event.status = "FAILED";
          event.error = errMsg;
          await eventRepo.save(event);
          await this.enqueueDeadLetter(event.id, event.workRequirementId, event.attempts, errMsg);
        }
      }
    } catch (err) {
      logger.error("[AI-Summary] Failed to reconcile stuck events:", err);
    }
  }

  // ─── Lifecycle ────────────────────────────────────────────────────────────

  startScheduler(intervalMs = 1000): void {
    if (this.pollInterval) return;
    this.pollInterval = setInterval(() => {
      this.pollDelayedJobs();
    }, intervalMs);
    logger.info("[AI-Summary] Queue scheduler started");
  }

  stopScheduler(): void {
    if (this.pollInterval) {
      clearInterval(this.pollInterval);
      this.pollInterval = null;
      logger.info("[AI-Summary] Queue scheduler stopped");
    }
  }
}

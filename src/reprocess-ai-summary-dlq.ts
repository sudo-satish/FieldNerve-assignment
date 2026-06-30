import { redisClient } from "./config/redis";
import { AppDataSource } from "./config/db";
import { AiSummaryEvent } from "./modules/ai-summary/ai-summary-event.entity";
import { WorkRequirement } from "./modules/work-requirements/work-requirement.entity";
import { logger } from "./config/logger";

/**
 * AI Summary DLQ Reprocessor
 *
 * Usage: npm run ai-summary-worker:reprocess-dlq
 *
 * Pops all dead-lettered AI summary events from queue:ai-summary:dlq,
 * resets their DB status to PENDING (attempts=0), and re-enqueues them
 * to the correct priority list so the worker can retry them.
 */
async function reprocessAiSummaryDlq() {
  logger.info("[AI-Summary DLQ] Connecting to database...");
  if (!AppDataSource.isInitialized) {
    await AppDataSource.initialize();
  }

  const dlqKey = "queue:ai-summary:dlq";
  const eventRepo = AppDataSource.getRepository(AiSummaryEvent);
  const reqRepo = AppDataSource.getRepository(WorkRequirement);

  let reprocessedCount = 0;

  while (true) {
    const jobStr = await redisClient.rpop(dlqKey);
    if (!jobStr) break;

    try {
      const dlqJob = JSON.parse(jobStr);

      // 1. Reset event in DB
      const dbEvent = await eventRepo.findOneBy({ id: dlqJob.eventId });
      if (dbEvent) {
        dbEvent.status = "PENDING";
        dbEvent.attempts = 0;
        dbEvent.error = undefined;
        await eventRepo.save(dbEvent);
      }

      // 2. Resolve priority from WorkRequirement (fall back to event's stored priority)
      const req = await reqRepo.findOneBy({ id: dlqJob.workRequirementId });
      const priority = req ? req.priority : (dbEvent?.priority ?? "MEDIUM");

      // 3. Re-enqueue to the correct priority list
      const activeJob = {
        eventId: dlqJob.eventId,
        workRequirementId: dlqJob.workRequirementId,
        priority,
        attempt: 0,
      };
      const targetKey = `queue:ai-summary:${priority.toUpperCase()}`;
      await redisClient.rpush(targetKey, JSON.stringify(activeJob));
      logger.info(`[AI-Summary DLQ] Promoted event ${dlqJob.eventId} from DLQ → ${targetKey}`);
      reprocessedCount++;
    } catch (err) {
      logger.error(`[AI-Summary DLQ] Failed to reprocess DLQ item: ${jobStr}`, err);
    }
  }

  logger.info(`[AI-Summary DLQ] Done. Reprocessed ${reprocessedCount} event(s).`);
  await AppDataSource.destroy();
  process.exit(0);
}

reprocessAiSummaryDlq().catch((err) => {
  logger.error("[AI-Summary DLQ] Fatal error:", err);
  process.exit(1);
});

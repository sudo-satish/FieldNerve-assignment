import { redisClient } from "./config/redis";
import { AppDataSource } from "./config/db";
import { RecommendationJob } from "./modules/work-requirements/recommendation-job.entity";
import { WorkRequirement } from "./modules/work-requirements/work-requirement.entity";
import { logger } from "./config/logger";

async function reprocessDlq() {
  logger.info("Initializing database connection for DLQ reprocessing...");
  
  if (!AppDataSource.isInitialized) {
    await AppDataSource.initialize();
  }

  const dlqKey = "queue:recommendations:dlq";
  const queueKey = "queue:recommendations";
  const jobRepo = AppDataSource.getRepository(RecommendationJob);

  const dlqLength = await redisClient.llen(dlqKey);
  logger.info(`Found ${dlqLength} jobs in Dead Letter Queue (DLQ). Starting promotion...`);

  let reprocessedCount = 0;

  while (true) {
    // Pop a job from DLQ
    const jobStr = await redisClient.rpop(dlqKey);
    if (!jobStr) {
      break;
    }

    try {
      const dlqJob = JSON.parse(jobStr);

      // 1. Reset job status in PostgreSQL to PENDING so UI polling shows it is retrying
      const dbJob = await jobRepo.findOneBy({ id: dlqJob.jobId });
      if (dbJob) {
        dbJob.status = "PENDING";
        dbJob.attempts = 0;
        dbJob.error = undefined;
        await jobRepo.save(dbJob);
      }

      // Query work requirement to get priority
      const reqRepo = AppDataSource.getRepository(WorkRequirement);
      const req = await reqRepo.findOneBy({ id: dlqJob.workRequirementId });
      const priority = req ? req.priority : "MEDIUM";

      // 2. Format job payload for active queue (reset attempt count to 0)
      const activeJob = {
        jobId: dlqJob.jobId,
        workRequirementId: dlqJob.workRequirementId,
        priority,
        attempt: 0,
      };

      // 3. Enqueue to active list
      const targetQueueKey = `queue:recommendations:${priority.toUpperCase()}`;
      await redisClient.rpush(targetQueueKey, JSON.stringify(activeJob));
      logger.info(`Promoted job ${dlqJob.jobId} from DLQ back to active queue ${targetQueueKey}`);
      reprocessedCount++;
    } catch (err) {
      logger.error(`Failed to reprocess DLQ job payload: ${jobStr}`, err);
    }
  }

  logger.info(`Reprocessing completed. Successfully promoted ${reprocessedCount} jobs.`);
  
  // Close connections
  if (AppDataSource.isInitialized) {
    await AppDataSource.destroy();
  }
  process.exit(0);
}

reprocessDlq().catch((err) => {
  logger.error("Fatal error during DLQ reprocessing:", err);
  process.exit(1);
});

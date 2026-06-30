import { redisClient } from "../../config/redis";
import { logger } from "../../config/logger";

export interface QueueJob {
  jobId: string;
  workRequirementId: number;
  attempt: number;
}

export class RecommendationQueueService {
  private queueKey = "queue:recommendations";
  private delayedKey = "queue:recommendations:delayed";
  private dlqKey = "queue:recommendations:dlq";
  private baseDelayMs = 1000; // 1 second
  private maxDelayMs = 30000; // 30 seconds
  private pollInterval: NodeJS.Timeout | null = null;

  async enqueueDeadLetter(jobId: string, workRequirementId: number, attempt: number, error: string): Promise<void> {
    const deadLetterJob = {
      jobId,
      workRequirementId,
      attempt,
      error,
      deadLetteredAt: new Date().toISOString(),
    };
    await redisClient.rpush(this.dlqKey, JSON.stringify(deadLetterJob));
    logger.warn(`Job ${jobId} moved to DLQ (attempts: ${attempt}) due to error: ${error}`);
  }

  async enqueue(jobId: string, workRequirementId: number, attempt = 0): Promise<void> {
    const job: QueueJob = { jobId, workRequirementId, attempt };
    await redisClient.rpush(this.queueKey, JSON.stringify(job));
    logger.info(`Enqueued job ${jobId} to active queue (attempt ${attempt})`);
  }

  async enqueueDelayed(jobId: string, workRequirementId: number, attempt: number): Promise<number> {
    const job: QueueJob = { jobId, workRequirementId, attempt };
    
    // Exponential backoff math: delay = min(maxDelay, baseDelay * 2^attempt)
    const delay = Math.min(this.maxDelayMs, this.baseDelayMs * Math.pow(2, attempt));
    // Jitter: uniform random value between 0 and delay
    const jitter = Math.random() * delay;
    const runAt = Date.now() + delay + jitter;

    await redisClient.zadd(this.delayedKey, runAt, JSON.stringify(job));
    const delaySec = ((delay + jitter) / 1000).toFixed(2);
    logger.info(`Enqueued job ${jobId} to delayed queue (run in ${delaySec}s, attempt ${attempt})`);
    return runAt;
  }

  async pollDelayedJobs(): Promise<void> {
    try {
      const now = Date.now();
      // Fetch all delayed jobs that are ready to run
      const readyJobs = await redisClient.zrangebyscore(this.delayedKey, 0, now);
      
      for (const jobStr of readyJobs) {
        // Atomic zrem to ensure only one worker/poller pulls it
        const removed = await redisClient.zrem(this.delayedKey, jobStr);
        if (removed > 0) {
          await redisClient.rpush(this.queueKey, jobStr);
          const job = JSON.parse(jobStr) as QueueJob;
          logger.info(`Promoted delayed job ${job.jobId} to active queue`);
        }
      }
    } catch (err) {
      logger.error("Failed to poll delayed jobs:", err);
    }
  }

  startScheduler(intervalMs = 1000): void {
    if (this.pollInterval) return;
    this.pollInterval = setInterval(() => {
      this.pollDelayedJobs();
    }, intervalMs);
    logger.info("Recommendation queue scheduler started");
  }

  stopScheduler(): void {
    if (this.pollInterval) {
      clearInterval(this.pollInterval);
      this.pollInterval = null;
      logger.info("Recommendation queue scheduler stopped");
    }
  }
}

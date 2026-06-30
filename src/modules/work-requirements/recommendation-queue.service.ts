import { redisClient } from "../../config/redis";
import { logger } from "../../config/logger";
import { AppDataSource } from "../../config/db";
import { RecommendationJob } from "./recommendation-job.entity";
import { WorkRequirement } from "./work-requirement.entity";
import { LessThan } from "typeorm";

export interface QueueJob {
  jobId: string;
  workRequirementId: number;
  priority: string;
  attempt: number;
}

export class RecommendationQueueService {
  private delayedKey = "queue:recommendations:delayed";
  private dlqKey = "queue:recommendations:dlq";
  private baseDelayMs = 1000; // 1 second
  private maxDelayMs = 30000; // 30 seconds
  private pollInterval: NodeJS.Timeout | null = null;
  private lastReconciliationTime = 0;
  public stuckJobTimeoutMs = 5 * 60 * 1000; // 5 minutes
  private maxAttempts = 3;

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

  getQueueKey(priority: string): string {
    const p = (priority || "MEDIUM").toUpperCase();
    return `queue:recommendations:${p}`;
  }

  async enqueue(jobId: string, workRequirementId: number, priority: string, attempt = 0): Promise<void> {
    const job: QueueJob = { jobId, workRequirementId, priority, attempt };
    const queueKey = this.getQueueKey(priority);
    await redisClient.rpush(queueKey, JSON.stringify(job));
    logger.info(`Enqueued job ${jobId} to active queue ${queueKey} (attempt ${attempt})`);
  }

  async enqueueDelayed(jobId: string, workRequirementId: number, priority: string, attempt: number): Promise<number> {
    const job: QueueJob = { jobId, workRequirementId, priority, attempt };
    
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
          const job = JSON.parse(jobStr) as QueueJob;
          const queueKey = this.getQueueKey(job.priority);
          await redisClient.rpush(queueKey, jobStr);
          logger.info(`Promoted delayed job ${job.jobId} to active queue ${queueKey}`);
        }
      }

      // Stuck Job Reconciliation check every 30 seconds
      if (now - this.lastReconciliationTime > 30000) {
        this.lastReconciliationTime = now;
        await this.reconcileStuckJobs();
      }
    } catch (err) {
      logger.error("Failed to poll delayed jobs:", err);
    }
  }

  async reconcileStuckJobs(): Promise<void> {
    try {
      const jobRepo = AppDataSource.getRepository(RecommendationJob);
      const cutoffTime = new Date(Date.now() - this.stuckJobTimeoutMs);
      
      const stuckJobs = await jobRepo.find({
        where: {
          status: "PROCESSING",
          updatedAt: LessThan(cutoffTime),
        },
      });

      if (stuckJobs.length === 0) return;

      logger.info(`Reconciler: Found ${stuckJobs.length} stuck PROCESSING jobs.`);

      const reqRepo = AppDataSource.getRepository(WorkRequirement);
      for (const job of stuckJobs) {
        if (job.attempts < this.maxAttempts) {
          const req = await reqRepo.findOneBy({ id: job.workRequirementId });
          const priority = req ? req.priority : "MEDIUM";
          
          logger.warn(`Reconciler: Job ${job.id} stuck. Re-enqueuing to active queue (attempts: ${job.attempts}/${this.maxAttempts})`);
          job.status = "PENDING";
          await jobRepo.save(job);
          await this.enqueue(job.id, job.workRequirementId, priority, job.attempts);
        } else {
          logger.error(`Reconciler: Job ${job.id} exceeded max attempts (${job.attempts}). Moving to DLQ.`);
          job.status = "FAILED";
          const errMsg = `Job stuck in PROCESSING and exceeded max attempts (${this.maxAttempts}).`;
          job.error = errMsg;
          await jobRepo.save(job);
          await this.enqueueDeadLetter(job.id, job.workRequirementId, job.attempts, errMsg);
        }
      }
    } catch (err) {
      logger.error("Failed to reconcile stuck jobs:", err);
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

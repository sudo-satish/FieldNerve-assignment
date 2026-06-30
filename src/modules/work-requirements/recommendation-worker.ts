import { redisClient } from "../../config/redis";
import { AppDataSource } from "../../config/db";
import { MoreThan } from "typeorm";
import { WorkRequirement } from "./work-requirement.entity";
import { RecommendationJob } from "./recommendation-job.entity";
import { Vendor } from "../vendors/vendor.entity";
import { RecommendationQueueService, QueueJob } from "./recommendation-queue.service";
import { logger } from "../../config/logger";
import { VendorRecommendation } from "./work-requirement.service";
import { AiSummaryOutboxPublisher } from "../ai-summary/ai-summary-outbox.publisher";

export class RecommendationWorker {
  private queueService = new RecommendationQueueService();
  private maxAttempts = 3;
  private batchSize = 100; // Small batch size to avoid OOM // Increase size after verifying APM memory and CPU usages.
  private running = false;
  private loopPromise: Promise<void> | null = null;

  start(): void {
    if (this.running) return;
    this.running = true;
    this.queueService.startScheduler();
    this.loopPromise = this.workLoop();
    logger.info("Recommendation worker started");
  }

  async stop(): Promise<void> {
    if (!this.running) return;
    this.running = false;
    this.queueService.stopScheduler();
    if (this.loopPromise) {
      await this.loopPromise;
    }
    logger.info("Recommendation worker stopped");
  }

  private async workLoop(): Promise<void> {
    while (this.running) {
      try {
        // RPOP from active queue (polling pattern for high mock compatibility and non-blocking safety)
        let jobStr = await redisClient.rpop("queue:recommendations:CRITICAL");
        if (!jobStr) jobStr = await redisClient.rpop("queue:recommendations:HIGH");
        if (!jobStr) jobStr = await redisClient.rpop("queue:recommendations:MEDIUM");
        if (!jobStr) jobStr = await redisClient.rpop("queue:recommendations:LOW");

        if (!jobStr) {
          // Sleep for 100ms when queue is empty to avoid high CPU usage
          await new Promise((resolve) => setTimeout(resolve, 100));
          continue;
        }

        const queueJob = JSON.parse(jobStr) as QueueJob;

        logger.info(`Worker processing job ${queueJob.jobId} for requirement ${queueJob.workRequirementId}`);
        await this.processJob(queueJob);
      } catch (err) {
        logger.error("Error in worker loop:", err);
        // Delay a bit before next iteration on error
        await new Promise((resolve) => setTimeout(resolve, 1000));
      }
    }
  }

  private async processJob(queueJob: QueueJob): Promise<void> {
    const jobRepo = AppDataSource.getRepository(RecommendationJob);
    const reqRepo = AppDataSource.getRepository(WorkRequirement);
    const vendorRepo = AppDataSource.getRepository(Vendor);

    const job = await jobRepo.findOneBy({ id: queueJob.jobId });
    if (!job) {
      logger.error(`Job ${queueJob.jobId} not found in database`);
      return;
    }

    if (job.status === "COMPLETED") {
      logger.warn(`Job ${queueJob.jobId} has already been completed. Skipping execution for idempotency.`);
      return;
    }

    try {
      // 1. Update job status to PROCESSING
      job.status = "PROCESSING";
      job.attempts = queueJob.attempt + 1;
      await jobRepo.save(job);

      // 2. Fetch the work requirement
      const requirement = await reqRepo.findOneBy({ id: queueJob.workRequirementId });
      if (!requirement) {
        throw new Error(`Work requirement ${queueJob.workRequirementId} not found`);
      }

      // 3. Process Vendors in batches to prevent OOM
      let lastSeenId = 0;
      let hasMore = true;
      const allRecommendations: VendorRecommendation[] = [];

      // Determine weights based on priority
      let ratingWeight = 0.20;
      let locationWeight = 0.30;
      let documentWeight = 0.20;
      let budgetWeight = 0.30;

      switch (requirement.priority.toUpperCase()) {
        case "LOW":
          ratingWeight = 0.15;
          locationWeight = 0.40;
          documentWeight = 0.15;
          budgetWeight = 0.30;
          break;
        case "MEDIUM":
          ratingWeight = 0.20;
          locationWeight = 0.30;
          documentWeight = 0.20;
          budgetWeight = 0.30;
          break;
        case "HIGH":
          ratingWeight = 0.30;
          locationWeight = 0.25;
          documentWeight = 0.30;
          budgetWeight = 0.15;
          break;
        case "CRITICAL":
          ratingWeight = 0.40;
          locationWeight = 0.20;
          documentWeight = 0.30;
          budgetWeight = 0.10;
          break;
      }

      const currentTime = new Date();

      while (hasMore) {
        // Query ACTIVE vendors of the same category in chunks using keyset pagination
        const vendors = await vendorRepo.find({
          where: {
            currentStatus: "ACTIVE",
            category: requirement.category,
            id: MoreThan(lastSeenId),
          },
          order: {
            id: "ASC",
          },
          relations: ["documents"],
          take: this.batchSize,
        });

        if (vendors.length === 0) {
          hasMore = false;
          break;
        }

        // Calculate scores for this batch
        for (const vendor of vendors) {
          // A. Rating Score
          const ratingScore = Math.min(100, Math.max(0, (vendor.rating / 5.0) * 100));

          // B. Location Score
          let locationScore = 10.0;
          let locationMatchDetail = "default (planetary distance)";
          const vendorLoc = vendor.operatingLocation.trim().toLowerCase();
          const reqLoc = requirement.location.trim().toLowerCase();

          if (vendorLoc === reqLoc) {
            locationScore = 100.0;
            locationMatchDetail = "exact match";
          } else {
            const vendorCountry = this.extractCountry(vendor.operatingLocation);
            const reqCountry = this.extractCountry(requirement.location);
            if (vendorCountry && reqCountry && vendorCountry === reqCountry) {
              locationScore = 50.0;
              locationMatchDetail = "same country";
            }
          }

          // C. Document Score
          let documentScore = 50.0;
          let compliantCount = 0;
          const totalDocs = vendor.documents ? vendor.documents.length : 0;
          let docDetail = "no documents registered (neutral)";

          if (totalDocs > 0) {
            for (const doc of vendor.documents) {
              const isVerified = doc.status === "VERIFIED";
              const isExpired = doc.expiryDate ? new Date(doc.expiryDate) <= currentTime : false;
              if (isVerified && !isExpired) {
                compliantCount++;
              }
            }
            documentScore = (compliantCount / totalDocs) * 100;
            docDetail = `${compliantCount}/${totalDocs} compliant (verified & unexpired)`;
          }

          // D. Budget Compatibility Score
          let budgetScore = 10.0;
          let budgetDetail = "exceeds estimated value significantly";

          if (vendor.rate <= requirement.estimatedValue) {
            budgetScore = 100.0;
            budgetDetail = "within estimated value";
          } else {
            const exceedRatio = (vendor.rate - requirement.estimatedValue) / requirement.estimatedValue;
            if (exceedRatio <= 0.20) {
              budgetScore = 70.0;
              budgetDetail = `exceeds estimated value by ${(exceedRatio * 100).toFixed(1)}% (<= 20%)`;
            } else if (exceedRatio <= 0.50) {
              budgetScore = 40.0;
              budgetDetail = `exceeds estimated value by ${(exceedRatio * 100).toFixed(1)}% (<= 50%)`;
            } else {
              budgetDetail = `exceeds estimated value by ${(exceedRatio * 100).toFixed(1)}% (> 50%)`;
            }
          }

          // Final score calculation
          const finalScore =
            ratingScore * ratingWeight +
            locationScore * locationWeight +
            documentScore * documentWeight +
            budgetScore * budgetWeight;

          const explanation = `Vendor '${vendor.name}' matches category '${requirement.category}' and is ACTIVE. ` +
            `Rating Score: ${ratingScore.toFixed(1)}/100 (based on rating ${vendor.rating}/5). ` +
            `Location Score: ${locationScore.toFixed(1)}/100 (relation: ${locationMatchDetail}). ` +
            `Document Score: ${documentScore.toFixed(1)}/100 (status: ${docDetail}). ` +
            `Budget Compatibility Score: ${budgetScore.toFixed(1)}/100 (vendor rate: ${vendor.rate}, requirement estimated value: ${requirement.estimatedValue} - ${budgetDetail}). ` +
            `Applying priority ${requirement.priority} weights (Rating: ${(ratingWeight * 100).toFixed(0)}%, ` +
            `Location: ${(locationWeight * 100).toFixed(0)}%, Documents: ${(documentWeight * 100).toFixed(0)}%, ` +
            `Budget: ${(budgetWeight * 100).toFixed(0)}%), ` +
            `the final recommendation score is ${finalScore.toFixed(2)}/100.`;

          const { documents, ...vendorDetails } = vendor;

          allRecommendations.push({
            vendor: vendorDetails,
            score: parseFloat(finalScore.toFixed(2)),
            breakdown: {
              ratingScore: parseFloat(ratingScore.toFixed(2)),
              locationScore: parseFloat(locationScore.toFixed(2)),
              documentScore: parseFloat(documentScore.toFixed(2)),
              budgetScore: parseFloat(budgetScore.toFixed(2)),
              weightsApplied: {
                rating: ratingWeight,
                location: locationWeight,
                documents: documentWeight,
                budget: budgetWeight,
              },
              explanation,
            },
          });
        }

        if (vendors.length > 0) {
          lastSeenId = vendors[vendors.length - 1].id;
        }
        if (vendors.length < this.batchSize) {
          hasMore = false;
        }
      }

      // 4. Sort and cap to top 50 results
      const sortedResults = allRecommendations
        .sort((a, b) => b.score - a.score)
        .slice(0, 50);

      // 5. Atomically mark job SUMMARIZING + INSERT outbox event in ONE transaction.
      //    Status lifecycle: PENDING → PROCESSING → SUMMARIZING → COMPLETED
      //    The job is NOT marked COMPLETED here — that only happens after the AI
      //    summary worker finishes processing the outbox event. This ensures the
      //    client-facing status accurately reflects where we are in the pipeline.
      let outboxEventId: string | null = null;
      await AppDataSource.transaction(async (manager) => {
        job.status = "SUMMARIZING";
        job.results = sortedResults;
        job.error = undefined;
        await manager.save(job);

        const outboxEvent = await AiSummaryOutboxPublisher.createEventInTransaction(
          manager,
          queueJob.workRequirementId,
          queueJob.jobId,
          queueJob.priority,
          sortedResults
        );
        outboxEventId = outboxEvent.id;
      });

      logger.info(`Job ${queueJob.jobId} vendors scored (${sortedResults.length} results). Awaiting AI summarization.`);

      // 6. Push to Redis AFTER the transaction commits (best-effort).
      //    If this fails, reconcileStuckEvents() will rescue the PENDING outbox row.
      if (outboxEventId) {
        await AiSummaryOutboxPublisher.enqueueToRedis(
          outboxEventId,
          queueJob.workRequirementId,
          queueJob.priority
        );
      }
    } catch (error: any) {
      logger.error(`Error processing job ${queueJob.jobId}:`, error);

      // 6. Handle retries with exponential backoff & jitter
      if (job.attempts < this.maxAttempts) {
        job.status = "PENDING";
        job.error = error.message || String(error);
        await jobRepo.save(job);

        // Schedule delayed retry
        await this.queueService.enqueueDelayed(job.id, queueJob.workRequirementId, queueJob.priority, job.attempts);
      } else {
        // Max attempts reached, mark as FAILED
        job.status = "FAILED";
        const errMsg = `Max attempts (${this.maxAttempts}) exceeded. Last error: ${error.message || String(error)}`;
        job.error = errMsg;
        await jobRepo.save(job);

        // Move to DLQ
        await this.queueService.enqueueDeadLetter(job.id, queueJob.workRequirementId, job.attempts, errMsg);
        logger.error(`Job ${queueJob.jobId} failed permanently after ${job.attempts} attempts`);
      }
    }
  }

  private extractCountry(location: string): string {
    const parts = location.split(",");
    if (parts.length === 0) return "";
    return parts[parts.length - 1].trim().toLowerCase();
  }
}

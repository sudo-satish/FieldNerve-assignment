import request from "supertest";
import app from "../../../app";
import { AppDataSource } from "../../../config/db";
import { WorkRequirement } from "../work-requirement.entity";
import { RecommendationJob } from "../recommendation-job.entity";
import { Vendor } from "../../vendors/vendor.entity";
import { VendorDocument } from "../../vendors/vendor-document.entity";
import { RecommendationWorker } from "../recommendation-worker";
import { RecommendationQueueService } from "../recommendation-queue.service";
import { AiSummaryWorker } from "../../ai-summary/ai-summary-worker";
import { redisClient } from "../../../config/redis";
import { Client } from "pg";

beforeAll(async () => {
  // Check and create test database automatically if not present
  const pgClient = new Client({
    host: process.env.DB_HOST || "localhost",
    port: parseInt(process.env.DB_PORT || "5432", 10),
    user: process.env.DB_USER || "nerveuser",
    password: process.env.DB_PASSWORD || "nervepassword",
    database: "postgres",
  });

  await pgClient.connect();
  try {
    const res = await pgClient.query("SELECT 1 FROM pg_database WHERE datname = 'nervedb_test'");
    if (res.rowCount === 0) {
      await pgClient.query("CREATE DATABASE nervedb_test");
    }
  } catch (err) {
    console.error("Failed to ensure test database exists:", err);
  } finally {
    await pgClient.end();
  }

  // Initialize the database connection before running tests
  if (!AppDataSource.isInitialized) {
    await AppDataSource.initialize();
  }
});

beforeEach(async () => {
  // Clear redis queue keys
  await redisClient.del("queue:recommendations");
  await redisClient.del("queue:recommendations:delayed");
  await redisClient.del("queue:recommendations:dlq");
  await redisClient.del("queue:recommendations:LOW");
  await redisClient.del("queue:recommendations:MEDIUM");
  await redisClient.del("queue:recommendations:HIGH");
  await redisClient.del("queue:recommendations:CRITICAL");

  // Clear tables in reverse dependency order
  const reqRepository = AppDataSource.getRepository(WorkRequirement);
  const docRepository = AppDataSource.getRepository(VendorDocument);
  const vendorRepository = AppDataSource.getRepository(Vendor);
  const jobRepository = AppDataSource.getRepository(RecommendationJob);

  await jobRepository.createQueryBuilder().delete().execute();
  await reqRepository.createQueryBuilder().delete().execute();
  await docRepository.createQueryBuilder().delete().execute();
  await vendorRepository.createQueryBuilder().delete().execute();
});

afterAll(async () => {
  if (AppDataSource.isInitialized) {
    await AppDataSource.destroy();
  }
});

describe("Work Requirement CRUD & Recommendation API", () => {
  const testRequirement = {
    title: "Software Engineering Project",
    category: "IT",
    location: "New York, USA",
    estimatedValue: 150000.0,
    priority: "HIGH",
    expectedStartDate: new Date("2028-10-15T00:00:00.000Z").toISOString(),
  };

  describe("POST /work-requirements", () => {
    it("should successfully create a new work requirement", async () => {
      const response = await request(app)
        .post("/work-requirements")
        .send(testRequirement);

      expect(response.status).toBe(201);
      expect(response.body).toHaveProperty("id");
      expect(response.body.title).toBe(testRequirement.title);
      expect(response.body.priority).toBe("HIGH");
      expect(response.body.estimatedValue).toBe(150000.0);
    });

    it("should return 400 validation error if required fields are missing", async () => {
      const response = await request(app)
        .post("/work-requirements")
        .send({ title: "Short" });

      expect(response.status).toBe(400);
      expect(response.body.message).toBe("Validation failed");
    });
  });

  describe("GET /work-requirements", () => {
    it("should retrieve all work requirements", async () => {
      const repository = AppDataSource.getRepository(WorkRequirement);
      await repository.save([
        repository.create(testRequirement),
        repository.create({
          ...testRequirement,
          title: "Logistics Project",
          category: "Logistics",
        }),
      ]);

      const response = await request(app).get("/work-requirements");
      expect(response.status).toBe(200);
      expect(response.body.length).toBe(2);
    });
  });

  describe("GET /work-requirements/:id", () => {
    it("should retrieve a single work requirement by ID", async () => {
      const repository = AppDataSource.getRepository(WorkRequirement);
      const saved = await repository.save(repository.create(testRequirement));

      const response = await request(app).get(`/work-requirements/${saved.id}`);
      expect(response.status).toBe(200);
      expect(response.body.title).toBe(testRequirement.title);
    });

    it("should return 404 if not found", async () => {
      const response = await request(app).get("/work-requirements/9999");
      expect(response.status).toBe(404);
    });
  });

  describe("PATCH /work-requirements/:id", () => {
    it("should update an existing work requirement", async () => {
      const repository = AppDataSource.getRepository(WorkRequirement);
      const saved = await repository.save(repository.create(testRequirement));

      const response = await request(app)
        .patch(`/work-requirements/${saved.id}`)
        .send({
          title: "Updated Title",
          priority: "CRITICAL",
        });

      expect(response.status).toBe(200);
      expect(response.body.title).toBe("Updated Title");
      expect(response.body.priority).toBe("CRITICAL");

      const inDb = await repository.findOneBy({ id: saved.id });
      expect(inDb?.title).toBe("Updated Title");
      expect(inDb?.priority).toBe("CRITICAL");
    });
  });

  describe("DELETE /work-requirements/:id", () => {
    it("should successfully delete a work requirement", async () => {
      const repository = AppDataSource.getRepository(WorkRequirement);
      const saved = await repository.save(repository.create(testRequirement));

      const response = await request(app).delete(`/work-requirements/${saved.id}`);
      expect(response.status).toBe(200);
      expect(response.body.message).toContain("deleted successfully");

      const deleted = await repository.findOneBy({ id: saved.id });
      expect(deleted).toBeNull();
    });
  });

  describe("Vendor Recommendations Async Flow", () => {
    it("should return 404 if no recommendation job has been triggered yet", async () => {
      const reqRepository = AppDataSource.getRepository(WorkRequirement);
      const req = await reqRepository.save(reqRepository.create(testRequirement));

      const response = await request(app).get(`/work-requirements/${req.id}/recommendations`);
      expect(response.status).toBe(404);
      expect(response.body.message).toContain("No recommendation job has been triggered");
    });

    it("should trigger a recommendation job, process it, and fetch completed recommendations", async () => {
      const vendorRepository = AppDataSource.getRepository(Vendor);
      const docRepository = AppDataSource.getRepository(VendorDocument);
      const reqRepository = AppDataSource.getRepository(WorkRequirement);

      // Create a requirement for "IT" in New York, USA
      const req = await reqRepository.save(reqRepository.create(testRequirement));

      // Vendor A: Active, IT category, 4.0 rating, location exact match, no documents, rate 120000.0 (<= 150000.0)
      await vendorRepository.save(
        vendorRepository.create({
          name: "Vendor A",
          vendorType: "Contractor",
          category: "IT",
          contactName: "Contact A",
          contactEmail: "a@example.com",
          contactPhone: "123",
          operatingLocation: "New York, USA",
          rating: 4.0,
          rate: 120000.0,
          currentStatus: "ACTIVE",
        })
      );

      // Vendor B: Active, IT category, 5.0 rating, location same country, 1 verified doc, 1 expired doc, rate 180000.0 (exceeds by 20%)
      const vendorB = await vendorRepository.save(
        vendorRepository.create({
          name: "Vendor B",
          vendorType: "Agency",
          category: "IT",
          contactName: "Contact B",
          contactEmail: "b@example.com",
          contactPhone: "456",
          operatingLocation: "San Francisco, USA",
          rating: 5.0,
          rate: 180000.0,
          currentStatus: "ACTIVE",
        })
      );

      // Add documents for Vendor B
      await docRepository.save([
        docRepository.create({
          vendorId: vendorB.id,
          documentType: "Tax ID",
          status: "VERIFIED",
          expiryDate: new Date("2030-01-01"), // future
        }),
        docRepository.create({
          vendorId: vendorB.id,
          documentType: "Insurance",
          status: "VERIFIED",
          expiryDate: new Date("2020-01-01"), // past / expired
        }),
      ]);

      // Trigger recommendation job (POST)
      const triggerResponse = await request(app)
        .post(`/work-requirements/${req.id}/recommendations`)
        .send();

      expect(triggerResponse.status).toBe(202);
      expect(triggerResponse.body.message).toContain("enqueued");
      expect(triggerResponse.body.job).toHaveProperty("id");
      expect(triggerResponse.body.job.status).toBe("PENDING");

      // Start both workers — rec worker scores vendors, AI summary worker completes the job
      const worker = new RecommendationWorker();
      const aiWorker = new AiSummaryWorker();
      worker.start();
      aiWorker.start();

      // Poll until the job is COMPLETED (requires both workers to finish)
      let completed = false;
      let recsResponse;

      for (let i = 0; i < 30; i++) {
        recsResponse = await request(app).get(`/work-requirements/${req.id}/recommendations`);
        expect(recsResponse.status).toBe(200);

        if (recsResponse.body.status === "COMPLETED") {
          completed = true;
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, 150));
      }

      await worker.stop();
      await aiWorker.stop();

      expect(completed).toBe(true);
      expect(recsResponse?.body.results.length).toBe(2);

      const recs = recsResponse?.body.results;

      // Check sorting order (Vendor A should be first, score 79.0 vs Vendor B score 68.0)
      expect(recs[0].vendor.name).toBe("Vendor A");
      expect(recs[0].score).toBe(79.0);
      expect(recs[0].breakdown.ratingScore).toBe(80.0);
      expect(recs[0].breakdown.locationScore).toBe(100.0);
      expect(recs[0].breakdown.documentScore).toBe(50.0);
      expect(recs[0].breakdown.budgetScore).toBe(100.0);

      expect(recs[1].vendor.name).toBe("Vendor B");
      expect(recs[1].score).toBe(68.0);
      expect(recs[1].breakdown.ratingScore).toBe(100.0);
      expect(recs[1].breakdown.locationScore).toBe(50.0);
      expect(recs[1].breakdown.documentScore).toBe(50.0);
      expect(recs[1].breakdown.budgetScore).toBe(70.0);
    });

    it("should query vendors in chunks/batches without crash", async () => {
      const vendorRepository = AppDataSource.getRepository(Vendor);
      const reqRepository = AppDataSource.getRepository(WorkRequirement);

      const req = await reqRepository.save(reqRepository.create(testRequirement));

      // Seed 12 active IT vendors
      for (let i = 0; i < 12; i++) {
        await vendorRepository.save(
          vendorRepository.create({
            name: `Vendor ${i}`,
            vendorType: "Contractor",
            category: "IT",
            contactName: `Contact ${i}`,
            contactEmail: `vendor${i}@example.com`,
            contactPhone: `${i}`,
            operatingLocation: "New York, USA",
            rating: 4.0,
            rate: 100000.0,
            currentStatus: "ACTIVE",
          })
        );
      }

      // Trigger job
      const triggerResponse = await request(app)
        .post(`/work-requirements/${req.id}/recommendations`)
        .send();
      expect(triggerResponse.status).toBe(202);

      const worker = new RecommendationWorker();
      const aiWorker = new AiSummaryWorker();
      // Set worker batch size to 5 to force chunking (12 vendors will take 3 batches)
      worker["batchSize"] = 5;
      worker.start();
      aiWorker.start();

      let completed = false;
      let recsResponse;

      for (let i = 0; i < 30; i++) {
        recsResponse = await request(app).get(`/work-requirements/${req.id}/recommendations`);
        if (recsResponse.body.status === "COMPLETED") {
          completed = true;
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, 150));
      }

      await worker.stop();
      await aiWorker.stop();

      expect(completed).toBe(true);
      // All 12 vendors should be returned in recommendations
      expect(recsResponse?.body.results.length).toBe(12);
    });

    it("should handle error retries with exponential backoff & jitter and eventually fail on too many retries", async () => {
      const reqRepository = AppDataSource.getRepository(WorkRequirement);
      const jobRepository = AppDataSource.getRepository(RecommendationJob);
      const req = await reqRepository.save(reqRepository.create(testRequirement));

      // Spy and mock Vendor repository to throw a DB error to simulate worker failure
      const vendorRepo = AppDataSource.getRepository(Vendor);
      const findSpy = jest.spyOn(vendorRepo, "find").mockRejectedValue(new Error("Database connection timed out"));

      // Trigger job
      const triggerResponse = await request(app)
        .post(`/work-requirements/${req.id}/recommendations`)
        .send();
      expect(triggerResponse.status).toBe(202);
      const jobId = triggerResponse.body.job.id;

      const worker = new RecommendationWorker();
      worker.start();

      // Poll until attempts > 0 (indicating at least one run has been completed and enqueued delayed)
      let rescheduled = false;
      for (let i = 0; i < 30; i++) {
        const job = await jobRepository.findOneBy({ id: jobId });
        if (job && job.attempts > 0 && job.status === "PENDING") {
          rescheduled = true;
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, 100));
      }

      await worker.stop();
      findSpy.mockRestore();

      expect(rescheduled).toBe(true);

      // Verify it was scheduled to Redis delayed set
      const delayedCount = await redisClient.zcard("queue:recommendations:delayed");
      expect(delayedCount).toBe(1);

      // Verify attempts = 1
      const job = await jobRepository.findOneBy({ id: jobId });
      expect(job?.attempts).toBe(1);
      expect(job?.status).toBe("PENDING");
      expect(job?.error).toContain("Database connection timed out");
    });

    it("should move job to DLQ when max retry attempts are exceeded", async () => {
      const reqRepository = AppDataSource.getRepository(WorkRequirement);
      const jobRepository = AppDataSource.getRepository(RecommendationJob);
      const req = await reqRepository.save(reqRepository.create(testRequirement));

      // Spy and mock Vendor repository to throw a DB error to simulate worker failure
      const vendorRepo = AppDataSource.getRepository(Vendor);
      const findSpy = jest.spyOn(vendorRepo, "find").mockRejectedValue(new Error("Database connection timed out"));

      // Trigger job
      const triggerResponse = await request(app)
        .post(`/work-requirements/${req.id}/recommendations`)
        .send();
      expect(triggerResponse.status).toBe(202);
      const jobId = triggerResponse.body.job.id;

      const worker = new RecommendationWorker();
      // Set maxAttempts to 1 to force immediate failure on first try
      worker["maxAttempts"] = 1;
      worker.start();

      // Poll until job is FAILED
      let failed = false;
      for (let i = 0; i < 30; i++) {
        const job = await jobRepository.findOneBy({ id: jobId });
        if (job && job.status === "FAILED") {
          failed = true;
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, 100));
      }

      await worker.stop();
      findSpy.mockRestore();

      expect(failed).toBe(true);

      // Verify it was moved to Redis DLQ
      const dlqCount = await redisClient.llen("queue:recommendations:dlq");
      expect(dlqCount).toBe(1);

      const dlqJobStr = await redisClient.lindex("queue:recommendations:dlq", 0);
      expect(dlqJobStr).not.toBeNull();
      const dlqJob = JSON.parse(dlqJobStr!);

      expect(dlqJob.jobId).toBe(jobId);
      expect(dlqJob.workRequirementId).toBe(req.id);
      expect(dlqJob.attempt).toBe(1);
      expect(dlqJob.error).toContain("Max attempts (1) exceeded. Last error: Database connection timed out");
      expect(dlqJob).toHaveProperty("deadLetteredAt");
    });

    it("should skip processing if the job status is already COMPLETED (idempotency)", async () => {
      const reqRepository = AppDataSource.getRepository(WorkRequirement);
      const jobRepository = AppDataSource.getRepository(RecommendationJob);
      const req = await reqRepository.save(reqRepository.create(testRequirement));

      // Create a job that is already marked as COMPLETED in DB
      const job = jobRepository.create({
        workRequirementId: req.id,
        status: "COMPLETED",
        attempts: 1,
        results: [],
      });
      await jobRepository.save(job);

      // Spy on vendor repository find to see if it is called
      const vendorRepo = AppDataSource.getRepository(Vendor);
      const findSpy = jest.spyOn(vendorRepo, "find");

      // Directly call worker processJob
      const worker = new RecommendationWorker();
      await worker["processJob"]({
        jobId: job.id,
        workRequirementId: req.id,
        priority: "HIGH",
        attempt: 1,
      });

      // Verify that vendorRepo.find was NEVER called, meaning the job processing was skipped
      expect(findSpy).not.toHaveBeenCalled();

      // Check that the job status remains COMPLETED
      const updatedJob = await jobRepository.findOneBy({ id: job.id });
      expect(updatedJob?.status).toBe("COMPLETED");

      findSpy.mockRestore();
    });

    it("should reconcile and re-enqueue stuck jobs that have remaining attempts", async () => {
      const reqRepository = AppDataSource.getRepository(WorkRequirement);
      const jobRepository = AppDataSource.getRepository(RecommendationJob);
      
      const req = await reqRepository.save(reqRepository.create(testRequirement));

      // Create a job in PROCESSING status
      const job = jobRepository.create({
        workRequirementId: req.id,
        status: "PROCESSING",
        attempts: 1,
        results: [],
      });
      await jobRepository.save(job);

      // Artificially modify updatedAt to be in the past (more than 5 mins ago)
      const pastDate = new Date(Date.now() - 6 * 60 * 1000);
      await jobRepository.update(job.id, { updatedAt: pastDate });

      const queueService = new RecommendationQueueService();
      // Configure short timeout for test
      queueService.stuckJobTimeoutMs = 1000; // 1 second
      
      // Wait a bit to ensure Date.now() - updatedAt > 1 second
      await new Promise((resolve) => setTimeout(resolve, 1100));

      await queueService.reconcileStuckJobs();

      // Verify DB job status is reset to PENDING
      const updatedJob = await jobRepository.findOneBy({ id: job.id });
      expect(updatedJob?.status).toBe("PENDING");

      // Verify job was enqueued back to Redis
      const queuedCount = await redisClient.llen("queue:recommendations:HIGH");
      expect(queuedCount).toBe(1);

      const queuedStr = await redisClient.rpop("queue:recommendations:HIGH");
      const queuedJob = JSON.parse(queuedStr!);
      expect(queuedJob.jobId).toBe(job.id);
      expect(queuedJob.attempt).toBe(1);
    });

    it("should move stuck jobs to DLQ if they exceed max attempts", async () => {
      const reqRepository = AppDataSource.getRepository(WorkRequirement);
      const jobRepository = AppDataSource.getRepository(RecommendationJob);
      
      const req = await reqRepository.save(reqRepository.create(testRequirement));

      // Create a job in PROCESSING status with 3 attempts
      const job = jobRepository.create({
        workRequirementId: req.id,
        status: "PROCESSING",
        attempts: 3,
        results: [],
      });
      await jobRepository.save(job);

      // Artificially modify updatedAt to be in the past (more than 5 mins ago)
      const pastDate = new Date(Date.now() - 6 * 60 * 1000);
      await jobRepository.update(job.id, { updatedAt: pastDate });

      const queueService = new RecommendationQueueService();
      queueService.stuckJobTimeoutMs = 1000; // 1 second
      
      await new Promise((resolve) => setTimeout(resolve, 1100));

      await queueService.reconcileStuckJobs();

      // Verify DB job status is FAILED
      const updatedJob = await jobRepository.findOneBy({ id: job.id });
      expect(updatedJob?.status).toBe("FAILED");
      expect(updatedJob?.error).toContain("Job stuck in PROCESSING and exceeded max attempts (3).");

      // Verify it was enqueued to Redis DLQ
      const dlqCount = await redisClient.llen("queue:recommendations:dlq");
      expect(dlqCount).toBe(1);

      const dlqJobStr = await redisClient.rpop("queue:recommendations:dlq");
      const dlqJob = JSON.parse(dlqJobStr!);
      expect(dlqJob.jobId).toBe(job.id);
      expect(dlqJob.attempt).toBe(3);
      expect(dlqJob.error).toContain("Job stuck in PROCESSING and exceeded max attempts (3).");
    });

    it("should process jobs in strict priority order (CRITICAL > HIGH > MEDIUM > LOW)", async () => {
      const reqRepository = AppDataSource.getRepository(WorkRequirement);
      const jobRepository = AppDataSource.getRepository(RecommendationJob);

      // Create requirements with different priorities
      const reqLow = await reqRepository.save(reqRepository.create({ ...testRequirement, title: "Low Req", priority: "LOW" }));
      const reqMedium = await reqRepository.save(reqRepository.create({ ...testRequirement, title: "Medium Req", priority: "MEDIUM" }));
      const reqHigh = await reqRepository.save(reqRepository.create({ ...testRequirement, title: "High Req", priority: "HIGH" }));
      const reqCritical = await reqRepository.save(reqRepository.create({ ...testRequirement, title: "Critical Req", priority: "CRITICAL" }));

      const queueService = new RecommendationQueueService();

      // Create recommendation jobs
      const jobLow = await jobRepository.save(jobRepository.create({ workRequirementId: reqLow.id, status: "PENDING" }));
      const jobMedium = await jobRepository.save(jobRepository.create({ workRequirementId: reqMedium.id, status: "PENDING" }));
      const jobHigh = await jobRepository.save(jobRepository.create({ workRequirementId: reqHigh.id, status: "PENDING" }));
      const jobCritical = await jobRepository.save(jobRepository.create({ workRequirementId: reqCritical.id, status: "PENDING" }));

      // Enqueue them out of order
      await queueService.enqueue(jobLow.id, reqLow.id, "LOW");
      await queueService.enqueue(jobMedium.id, reqMedium.id, "MEDIUM");
      await queueService.enqueue(jobCritical.id, reqCritical.id, "CRITICAL");
      await queueService.enqueue(jobHigh.id, reqHigh.id, "HIGH");

      // Verify they got routed to different lists in Redis
      expect(await redisClient.llen("queue:recommendations:LOW")).toBe(1);
      expect(await redisClient.llen("queue:recommendations:MEDIUM")).toBe(1);
      expect(await redisClient.llen("queue:recommendations:HIGH")).toBe(1);
      expect(await redisClient.llen("queue:recommendations:CRITICAL")).toBe(1);

      // Consume one by one and assert the worker pops them in priority order
      const worker = new RecommendationWorker();
      const processedJobIds: string[] = [];

      // Spy on processJob to track the order of calls
      const processSpy = jest.spyOn(worker as any, "processJob").mockImplementation(async (queueJob: any) => {
        processedJobIds.push(queueJob.jobId);
      });

      worker.start();

      let attempts = 0;
      while (processedJobIds.length < 4 && attempts < 30) {
        await new Promise((resolve) => setTimeout(resolve, 100));
        attempts++;
      }

      await worker.stop();
      processSpy.mockRestore();

      // Assert that critical was processed first, then high, then medium, then low
      expect(processedJobIds).toEqual([
        jobCritical.id,
        jobHigh.id,
        jobMedium.id,
        jobLow.id,
      ]);
    });
  });
});

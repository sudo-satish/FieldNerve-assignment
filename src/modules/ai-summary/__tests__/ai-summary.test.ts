import { AppDataSource } from "../../../config/db";
import { WorkRequirement } from "../../work-requirements/work-requirement.entity";
import { RecommendationJob } from "../../work-requirements/recommendation-job.entity";
import { AiSummaryEvent } from "../ai-summary-event.entity";
import { AiSummaryWorker } from "../ai-summary-worker";
import { AiSummaryQueueService } from "../ai-summary-queue.service";
import { AiSummaryOutboxPublisher } from "../ai-summary-outbox.publisher";
import { RecommendationWorker } from "../../work-requirements/recommendation-worker";
import { RecommendationQueueService } from "../../work-requirements/recommendation-queue.service";
import { Vendor } from "../../vendors/vendor.entity";
import { redisClient } from "../../../config/redis";
import { Client } from "pg";

// ─── Setup / Teardown ────────────────────────────────────────────────────────

beforeAll(async () => {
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
  } finally {
    await pgClient.end();
  }
  if (!AppDataSource.isInitialized) {
    await AppDataSource.initialize();
  }
});

beforeEach(async () => {
  // Clear all Redis queues used by both systems
  const keysToFlush = [
    "queue:recommendations:CRITICAL",
    "queue:recommendations:HIGH",
    "queue:recommendations:MEDIUM",
    "queue:recommendations:LOW",
    "queue:recommendations:delayed",
    "queue:recommendations:dlq",
    "queue:ai-summary:CRITICAL",
    "queue:ai-summary:HIGH",
    "queue:ai-summary:MEDIUM",
    "queue:ai-summary:LOW",
    "queue:ai-summary:delayed",
    "queue:ai-summary:dlq",
  ];
  for (const key of keysToFlush) {
    await redisClient.del(key);
  }
  // Clear tables
  const eventRepo = AppDataSource.getRepository(AiSummaryEvent);
  const jobRepo = AppDataSource.getRepository(RecommendationJob);
  const reqRepo = AppDataSource.getRepository(WorkRequirement);
  const vendorRepo = AppDataSource.getRepository(Vendor);
  await eventRepo.createQueryBuilder().delete().execute();
  await jobRepo.createQueryBuilder().delete().execute();
  await reqRepo.createQueryBuilder().delete().execute();
  await vendorRepo.createQueryBuilder().delete().execute();
});

afterAll(async () => {
  if (AppDataSource.isInitialized) {
    await AppDataSource.destroy();
  }
});

// ─── Test Data ───────────────────────────────────────────────────────────────

const testRequirement = {
  title: "AI Summary Test Project",
  category: "IT",
  location: "New York, USA",
  estimatedValue: 100000.0,
  priority: "HIGH",
  status: "OPEN",
  expectedStartDate: new Date("2028-10-15T00:00:00.000Z").toISOString(),
};

const testResults = [
  { vendorId: 1, vendorName: "Acme Corp", score: 90 },
  { vendorId: 2, vendorName: "Beta LLC",  score: 75 },
];

// ─── Test Suite ───────────────────────────────────────────────────────────────

describe("AI Summary Outbox & Worker", () => {

  // ── 1. Outbox Publisher ───────────────────────────────────────────────────

  describe("AiSummaryOutboxPublisher", () => {
    it("should create an AiSummaryEvent row in DB and enqueue to Redis on publish", async () => {
      const reqRepo = AppDataSource.getRepository(WorkRequirement);
      const req = await reqRepo.save(reqRepo.create(testRequirement));

      const jobId = "test-job-uuid-001";
      const event = await AiSummaryOutboxPublisher.publish(req.id, jobId, "HIGH", testResults);

      // DB assertions
      expect(event.id).toBeDefined();
      expect(event.workRequirementId).toBe(req.id);
      expect(event.recommendationJobId).toBe(jobId);
      expect(event.priority).toBe("HIGH");
      expect(event.status).toBe("PENDING");
      expect(event.payload.results).toHaveLength(2);

      // Redis assertion — should be in HIGH queue
      const queueLen = await redisClient.llen("queue:ai-summary:HIGH");
      expect(queueLen).toBe(1);

      const rawJob = await redisClient.rpop("queue:ai-summary:HIGH");
      const job = JSON.parse(rawJob!);
      expect(job.eventId).toBe(event.id);
      expect(job.priority).toBe("HIGH");
    });
  });

  // ── 2. Priority Queue Routing ─────────────────────────────────────────────

  describe("AiSummaryQueueService", () => {
    it("should route events to the correct priority Redis list", async () => {
      const service = new AiSummaryQueueService();
      const reqRepo = AppDataSource.getRepository(WorkRequirement);
      const eventRepo = AppDataSource.getRepository(AiSummaryEvent);
      const req = await reqRepo.save(reqRepo.create(testRequirement));

      const createEvent = (p: string) =>
        eventRepo.save(eventRepo.create({
          workRequirementId: req.id,
          recommendationJobId: "job-001",
          priority: p,
          status: "PENDING",
          payload: { results: testResults },
        }));

      const evLow = await createEvent("LOW");
      const evMedium = await createEvent("MEDIUM");
      const evHigh = await createEvent("HIGH");
      const evCritical = await createEvent("CRITICAL");

      await service.enqueue(evLow.id, req.id, "LOW");
      await service.enqueue(evMedium.id, req.id, "MEDIUM");
      await service.enqueue(evHigh.id, req.id, "HIGH");
      await service.enqueue(evCritical.id, req.id, "CRITICAL");

      expect(await redisClient.llen("queue:ai-summary:LOW")).toBe(1);
      expect(await redisClient.llen("queue:ai-summary:MEDIUM")).toBe(1);
      expect(await redisClient.llen("queue:ai-summary:HIGH")).toBe(1);
      expect(await redisClient.llen("queue:ai-summary:CRITICAL")).toBe(1);
    });

    it("should promote delayed jobs to the correct priority list", async () => {
      const service = new AiSummaryQueueService();
      const reqRepo = AppDataSource.getRepository(WorkRequirement);
      const eventRepo = AppDataSource.getRepository(AiSummaryEvent);
      const req = await reqRepo.save(reqRepo.create(testRequirement));
      const event = await eventRepo.save(eventRepo.create({
        workRequirementId: req.id,
        recommendationJobId: "job-002",
        priority: "HIGH",
        status: "PENDING",
        payload: { results: [] },
      }));

      // Enqueue with a past timestamp so it's immediately ready
      const pastTime = Date.now() - 5000;
      const job = { eventId: event.id, workRequirementId: req.id, priority: "HIGH", attempt: 1 };
      await redisClient.zadd("queue:ai-summary:delayed", pastTime, JSON.stringify(job));

      await service.pollDelayedJobs();

      const queueLen = await redisClient.llen("queue:ai-summary:HIGH");
      expect(queueLen).toBe(1);

      const delayedLen = await redisClient.zcard("queue:ai-summary:delayed");
      expect(delayedLen).toBe(0);
    });
  });

  // ── 3. Worker — Dummy Processor & Idempotency ────────────────────────────

  describe("AiSummaryWorker", () => {
    it("should process an AI summary event end-to-end and mark it COMPLETED", async () => {
      const reqRepo = AppDataSource.getRepository(WorkRequirement);
      const jobRepo = AppDataSource.getRepository(RecommendationJob);
      const eventRepo = AppDataSource.getRepository(AiSummaryEvent);
      const service = new AiSummaryQueueService();

      const req = await reqRepo.save(reqRepo.create(testRequirement));

      // Seed a real RecommendationJob in SUMMARIZING state (vendors scored, AI pending)
      const recJob = await jobRepo.save(jobRepo.create({
        workRequirementId: req.id,
        status: "SUMMARIZING",
        attempts: 1,
        results: testResults,
      }));

      const event = await eventRepo.save(eventRepo.create({
        workRequirementId: req.id,
        recommendationJobId: recJob.id,   // real UUID FK
        priority: "HIGH",
        status: "PENDING",
        payload: { results: testResults },
      }));

      await service.enqueue(event.id, req.id, "HIGH");

      const worker = new AiSummaryWorker();
      worker.start();

      let completed = false;
      for (let i = 0; i < 30; i++) {
        await new Promise((r) => setTimeout(r, 100));
        const updated = await eventRepo.findOneBy({ id: event.id });
        if (updated?.status === "COMPLETED") { completed = true; break; }
      }
      await worker.stop();

      expect(completed).toBe(true);

      // AI summary event should be COMPLETED with summary text
      const finalEvent = await eventRepo.findOneBy({ id: event.id });
      expect(finalEvent?.status).toBe("COMPLETED");
      expect(finalEvent?.payload?.summary).toContain("[LLM]");
      expect(finalEvent?.payload?.summary).toContain("Acme Corp");

      // The RecommendationJob should also be COMPLETED now (pipeline fully closed)
      const finalRecJob = await jobRepo.findOneBy({ id: recJob.id });
      expect(finalRecJob?.status).toBe("COMPLETED");
    });

    it("should skip processing if the event is already COMPLETED (idempotency)", async () => {
      const reqRepo = AppDataSource.getRepository(WorkRequirement);
      const eventRepo = AppDataSource.getRepository(AiSummaryEvent);

      const req = await reqRepo.save(reqRepo.create(testRequirement));
      const event = await eventRepo.save(eventRepo.create({
        workRequirementId: req.id,
        recommendationJobId: "job-004",
        priority: "HIGH",
        status: "COMPLETED",  // Already done
        attempts: 1,
        payload: { results: testResults, summary: "existing summary" },
      }));

      const worker = new AiSummaryWorker();
      const spy = jest.spyOn(worker as any, "mockLlmCall");

      // Directly invoke processEvent with the completed event
      await (worker as any).processEvent({
        eventId: event.id,
        workRequirementId: req.id,
        priority: "HIGH",
        attempt: 0,
      });

      expect(spy).not.toHaveBeenCalled();
      // Confirm DB status is still COMPLETED (unchanged)
      const finalEvent = await eventRepo.findOneBy({ id: event.id });
      expect(finalEvent?.status).toBe("COMPLETED");
      spy.mockRestore();
    });

    it("should use circuit-open fallback and mark job COMPLETED without LLM when circuit is OPEN", async () => {
      const reqRepo = AppDataSource.getRepository(WorkRequirement);
      const jobRepo = AppDataSource.getRepository(RecommendationJob);
      const eventRepo = AppDataSource.getRepository(AiSummaryEvent);
      const service = new AiSummaryQueueService();

      const req = await reqRepo.save(reqRepo.create(testRequirement));
      const recJob = await jobRepo.save(jobRepo.create({
        workRequirementId: req.id,
        status: "SUMMARIZING",
        attempts: 1,
        results: testResults,
      }));
      const event = await eventRepo.save(eventRepo.create({
        workRequirementId: req.id,
        recommendationJobId: recJob.id,
        priority: "HIGH",
        status: "PENDING",
        payload: { results: testResults },
      }));

      await service.enqueue(event.id, req.id, "HIGH");

      const worker = new AiSummaryWorker();
      // Force the circuit open immediately — threshold = 1 failure, timeout = 60s
      const breaker = new (require("../llm-circuit-breaker").LlmCircuitBreaker)(1, 60_000);
      // Pre-trip the circuit by recording a failure
      (breaker as any).failureCount = 1;
      (breaker as any).state = "OPEN";
      (breaker as any).lastOpenedAt = Date.now();
      (worker as any).circuitBreaker = breaker;

      worker.start();

      let completed = false;
      for (let i = 0; i < 30; i++) {
        await new Promise((r) => setTimeout(r, 100));
        const updated = await jobRepo.findOneBy({ id: recJob.id });
        if (updated?.status === "COMPLETED") { completed = true; break; }
      }
      await worker.stop();

      expect(completed).toBe(true);

      // AiSummaryEvent should be COMPLETED with circuitOpen flag
      const finalEvent = await eventRepo.findOneBy({ id: event.id });
      expect(finalEvent?.status).toBe("COMPLETED");
      expect(finalEvent?.payload?.circuitOpen).toBe(true);
      expect(finalEvent?.payload?.summary).toContain("[Skipped]");

      // RecommendationJob should be COMPLETED (graceful degradation, not stuck)
      const finalRecJob = await jobRepo.findOneBy({ id: recJob.id });
      expect(finalRecJob?.status).toBe("COMPLETED");
    });

    it("should retry with backoff and eventually move to DLQ on max failures", async () => {
      const reqRepo = AppDataSource.getRepository(WorkRequirement);
      const eventRepo = AppDataSource.getRepository(AiSummaryEvent);
      const service = new AiSummaryQueueService();

      const req = await reqRepo.save(reqRepo.create(testRequirement));
      const event = await eventRepo.save(eventRepo.create({
        workRequirementId: req.id,
        recommendationJobId: "job-005",
        priority: "HIGH",
        status: "PENDING",
        attempts: 2, // 1 attempt away from DLQ
        payload: { results: testResults },
      }));

      await service.enqueue(event.id, req.id, "HIGH", 2);

      const worker = new AiSummaryWorker();
      // Force the AI processor to always throw
      jest.spyOn(worker as any, "dummyAiProcessor").mockRejectedValue(new Error("AI API is down"));

      worker.start();

      let failed = false;
      for (let i = 0; i < 30; i++) {
        await new Promise((r) => setTimeout(r, 100));
        const updated = await eventRepo.findOneBy({ id: event.id });
        if (updated?.status === "FAILED") { failed = true; break; }
      }
      await worker.stop();

      expect(failed).toBe(true);
      const dlqLen = await redisClient.llen("queue:ai-summary:dlq");
      expect(dlqLen).toBe(1);
    });

    it("should process CRITICAL events before HIGH when both are queued", async () => {
      const reqRepo = AppDataSource.getRepository(WorkRequirement);
      const eventRepo = AppDataSource.getRepository(AiSummaryEvent);
      const service = new AiSummaryQueueService();

      const req = await reqRepo.save(reqRepo.create(testRequirement));

      const evHigh = await eventRepo.save(eventRepo.create({
        workRequirementId: req.id, recommendationJobId: "job-006", priority: "HIGH",
        status: "PENDING", payload: { results: testResults },
      }));
      const evCritical = await eventRepo.save(eventRepo.create({
        workRequirementId: req.id, recommendationJobId: "job-007", priority: "CRITICAL",
        status: "PENDING", payload: { results: testResults },
      }));

      await service.enqueue(evHigh.id, req.id, "HIGH");
      await service.enqueue(evCritical.id, req.id, "CRITICAL");

      const processedOrder: string[] = [];
      const worker = new AiSummaryWorker();
      jest.spyOn(worker as any, "processEvent").mockImplementation(async (job: any) => {
        processedOrder.push(job.eventId);
      });

      worker.start();
      let attempts = 0;
      while (processedOrder.length < 2 && attempts++ < 30) {
        await new Promise((r) => setTimeout(r, 100));
      }
      await worker.stop();

      expect(processedOrder[0]).toBe(evCritical.id);
      expect(processedOrder[1]).toBe(evHigh.id);
    });
  });

  // ── 4. End-to-End: Recommendation completion → AI summary event ──────────

  describe("End-to-End: Recommendation → AI Summary", () => {
    it("should create an AiSummaryEvent when recommendation job completes", async () => {
      const reqRepo = AppDataSource.getRepository(WorkRequirement);
      const jobRepo = AppDataSource.getRepository(RecommendationJob);
      const eventRepo = AppDataSource.getRepository(AiSummaryEvent);
      const vendorRepo = AppDataSource.getRepository(Vendor);

      const req = await reqRepo.save(reqRepo.create(testRequirement));

      // Seed one matching vendor so there's something to recommend
      await vendorRepo.save(vendorRepo.create({
        name: "Alpha Vendor",
        vendorType: "Contractor",
        category: "IT",
        contactName: "Alice",
        contactEmail: "alice@alpha.com",
        contactPhone: "123456",
        currentStatus: "ACTIVE",
        operatingLocation: "New York, USA",
        rating: 4.5,
        rate: 90000,
      }));

      const recQueueService = new RecommendationQueueService();
      const recJob = jobRepo.create({ workRequirementId: req.id, status: "PENDING", attempts: 0 });
      const savedJob = await jobRepo.save(recJob);
      await recQueueService.enqueue(savedJob.id, req.id, "HIGH");

      const recWorker = new RecommendationWorker();
      recWorker.start();

      // Wait for rec job to reach SUMMARIZING (vendors scored, AI summary pending)
      let isSummarizing = false;
      for (let i = 0; i < 50; i++) {
        await new Promise((r) => setTimeout(r, 100));
        const updated = await jobRepo.findOneBy({ id: savedJob.id });
        if (updated?.status === "SUMMARIZING") { isSummarizing = true; break; }
      }
      await recWorker.stop();
      expect(isSummarizing).toBe(true);

      // An AiSummaryEvent should now exist in DB (published by the outbox)
      const events = await eventRepo.find({ where: { recommendationJobId: savedJob.id } });
      expect(events.length).toBe(1);
      expect(events[0].status).toBe("PENDING");
      expect(events[0].priority).toBe("HIGH");
      expect(events[0].payload.results.length).toBeGreaterThan(0);

      // It should also be in the HIGH Redis queue
      const queueLen = await redisClient.llen("queue:ai-summary:HIGH");
      expect(queueLen).toBe(1);

      // Now start the AI summary worker — it should mark the RecommendationJob COMPLETED
      const aiWorker = new AiSummaryWorker();
      aiWorker.start();

      let isCompleted = false;
      for (let i = 0; i < 30; i++) {
        await new Promise((r) => setTimeout(r, 100));
        const updated = await jobRepo.findOneBy({ id: savedJob.id });
        if (updated?.status === "COMPLETED") { isCompleted = true; break; }
      }
      await aiWorker.stop();
      expect(isCompleted).toBe(true);
    }, 15000);
  });
});

# Design Decisions & Tradeoffs - Vendor Recommendation Queue

This document outlines the architectural decisions, math logic, and tradeoffs implemented for the **Work Requirements & Asynchronous Vendor Recommendation Engine**.

---

## 1. Architectural Decisions & Rationale

### A. Asynchronous Execution Model
- **Decision**: Trigger vendor recommendations as a background job (`POST /work-requirements/:id/recommendations` returning `202 Accepted`) and poll for results (`GET /work-requirements/:id/recommendations`).
- **Rationale**: Synchronous calculation for 1M+ vendors is a heavy database and CPU operation. Under 100 concurrent requests, synchronous handling would block the Node.js event loop, deplete database connections, and crash the process with Out-Of-Memory (OOM) errors. Async execution keeps the Express API lightweight and responsive.

### B. Decoupled Standalone Worker Processes
- **Decision**: Remove background queue polling from the Express API server startup (`src/index.ts`) and create a standalone entrypoint (`src/worker.ts`) run independently via `npm run worker`.
- **Rationale**: Decoupling allows independent horizontal scaling. Under high load, we can scale the API server separately from the worker queue consumers. Multiple worker processes can run concurrently on different containers/nodes.

### C. Custom Redis Queue with Exponential Backoff & Jitter
- **Decision**: Build a custom Redis-backed list (`queue:recommendations`) and sorted-set (`queue:recommendations:delayed`) queue instead of pulling in BullMQ or another heavy library.
- **Rationale**: Keeps external dependencies low and maintains simple mock compatibility (`ioredis-mock`) for fast Jest test executions.
- **Backoff & Jitter Math**: Retries wait `min(30s, 1s * 2^attempt)` + `random(0, delay)`. Jitter prevents **thundering herd** problems (where multiple failing workers retry at the exact same millisecond and overload the database).

### D. Dead Letter Queue (DLQ)
- **Decision**: Route permanently failed jobs (attempts >= 3) to a Redis list `queue:recommendations:dlq`.
- **Rationale**: Prevents broken jobs (e.g., deleted work requirements or corrupted data) from looping infinitely, consuming worker cycles, and polluting active logs. It isolates failures for easier monitoring and manual replay.

### E. OOM Prevention & Scaling via Keyset Pagination
- **Decision**: The worker queries vendors from PostgreSQL in batches of 100 using keyset pagination (`id > lastSeenId`) and category filters rather than fetching all active vendors into memory or using `skip/offset` pagination.
- **Rationale**: Offset pagination (`skip/offset`) degrades significantly in speed for late-stage offsets (e.g. querying records past 500,000) because the database still has to scan and discard all preceding rows. Keyset pagination utilizes the primary key index directly, guaranteeing $O(\log N)$ query speed throughout the entire dataset. In-memory footprint is bound strictly to $O(BatchSize)$ preventing OOM.

### F. Stuck Job Reconciler
- **Decision**: Run a periodic poller/reconciler inside the queue scheduler that searches PostgreSQL for jobs stuck in `PROCESSING` status for over 5 minutes.
- **Rationale**: If a worker process crashes, terminates, or gets killed mid-job, the job is popped from Redis but remains stuck in the database as `PROCESSING`. The reconciler automatically detects these jobs, resets their database status, and re-queues them to Redis (or routes them to the DLQ if they exceed max attempts).

---

## 2. Recommendation Scoring Engine Decisions

The engine scores active, category-matching vendors from 0 to 100 using four dimensions:
1. **Rating Score**: Normalized `(vendor.rating / 5) * 100`.
2. **Location Proximity**: Exact match (100 pts) > same country (50 pts) > other (10 pts).
3. **Document Compliance**: Ratio of verified, unexpired documents (new/empty vendors default to a neutral 50 pts).
4. **Budget Compatibility**: Standard rate compared against work requirement estimated value:
   - Within budget: 100 pts.
   - <= 20% over budget: 70 pts.
   - <= 50% over budget: 40 pts.
   - Otherwise: 10 pts.

Weights vary dynamically depending on the requirement's **Priority**:
- **LOW** (Cost & Proximity focus): 40% Location, 30% Budget, 15% Rating, 15% Documents.
- **MEDIUM** (Balanced): 30% Location, 30% Budget, 20% Rating, 20% Documents.
- **HIGH** (Quality focus): 25% Location, 15% Budget, 30% Rating, 30% Documents.
- **CRITICAL** (Reliability focus): 20% Location, 10% Budget, 40% Rating, 30% Documents.

---

## 3. Tradeoffs & Alternatives

| Tradeoff Dimension | Selected Approach (Decoupled Queue & Custom Worker) | Alternative Approach (Synchronous inline API calculation) | Alternative Approach (BullMQ library integration) |
| :--- | :--- | :--- | :--- |
| **Memory Consumption (OOM)** | **Low / Constant** ($O(BatchSize)$). Safe for millions of database records. | **High** ($O(TotalRecords)$). High crash probability. | **Low / Constant**. |
| **API Latency & Response** | **Extremely Low** (sub-10ms enqueuing, client polls later). | **High** (increases linearly with database size, blocking API threads). | **Extremely Low**. |
| **Eventual Consistency** | **Yes** (client must handle polling states / loaders). | **No** (results are immediately visible). | **Yes**. |
| **Operational Complexity** | **Medium** (requires running Redis + background worker processes). | **Low** (only runs the web process). | **High** (adds Bull/BullMQ dependency, Lua scripts, and Redis configuration). |
| **Code Maintenance** | **Medium** (we manage custom retry loops, delay schedulers, and DLQ). | **Low** (single controller method). | **Low / Medium** (rely on BullMQ's built-in features, but requires maintaining library updates). |

---

## 3. AI Summarization — Outbox Pattern

### G. Outbox Pattern for AI Summary Event Publishing
- **Decision**: When a recommendation job reaches `COMPLETED`, the worker wraps two writes in a **single `AppDataSource.transaction()`**:
  1. `manager.save(job)` — mark `RecommendationJob` as **`SUMMARIZING`** (not `COMPLETED`)
  2. `AiSummaryOutboxPublisher.createEventInTransaction(manager, ...)` — INSERT `AiSummaryEvent` (status=`PENDING`)

  After the transaction commits, a best-effort `enqueueToRedis()` pushes to `queue:ai-summary:<PRIORITY>`.
  The AI Summary Worker transitions the `RecommendationJob` to **`COMPLETED`** once summarization finishes.
- **Full status lifecycle**:
  ```
  PENDING → PROCESSING → SUMMARIZING → COMPLETED
                               └──(AI DLQ, permanent failure)→ COMPLETED
                                       (error note set; vendor data still available)
  ```
- **Why `SUMMARIZING` matters**: Without this intermediate status, the job would show `COMPLETED` to clients while the AI summarization pipeline is still running. `SUMMARIZING` communicates accurately where the job is in the pipeline.
- **Why the transaction is critical**: Without it, a crash between the two `save()` calls leaves the job `COMPLETED` with no outbox row — the AI summary is silently lost forever with no way to recover. Wrapping both in one transaction guarantees **either both writes commit or neither does**.
- **Redis is outside the transaction intentionally**: Redis cannot participate in a Postgres transaction. The push is best-effort; if it fails, `reconcileStuckEvents()` scans for `AiSummaryEvent` rows stuck in `PENDING` for >5 minutes and re-enqueues them. This gives **at-least-once delivery** without a distributed transaction.
- **Permanent AI failure handling**: If the AI summary exceeds max attempts and moves to DLQ, the `RecommendationJob` is still transitioned to `COMPLETED` with an error note — the vendor recommendations are valid and the job should not stay stuck in `SUMMARIZING` forever.

### H. Decoupled AI Summary Worker
- **Decision**: Run a standalone `AiSummaryWorker` process (`npm run ai-summary-worker`) completely independent from both the API server and the recommendation worker. It pops jobs from `queue:ai-summary:CRITICAL → HIGH → MEDIUM → LOW` using the same strict priority-seek pattern.
- **Rationale**: AI API calls (OpenAI, Gemini) are slow (100ms–10s), expensive, and rate-limited. Running them in the same process as either the API or the recommendation engine would create backpressure and inflate P99 latency. Separate processes can be scaled independently based on AI API throughput limits.
- **Priority Inheritance**: The AI summary event inherits the `priority` from the originating `WorkRequirement`. A `CRITICAL` work requirement's recommendation summary is processed before a `LOW` one.
- **Dummy Processor**: `dummyAiProcessor()` is a clearly-marked stub that sleeps 100ms and returns a structured placeholder. Replace the body with an OpenAI/Gemini API call — no other code changes needed.
- **DLQ Reprocessor**: `npm run ai-summary-worker:reprocess-dlq` drains `queue:ai-summary:dlq`, resets event statuses to `PENDING`, and re-routes to the correct priority list.


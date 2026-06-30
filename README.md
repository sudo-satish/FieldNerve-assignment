# NerveField API — Vendor Recommendation & AI Summarization Engine

Express.js API with TypeScript, TypeORM, and PostgreSQL for managing work requirements, vendor discovery, multi-dimensional scoring, and AI-powered summarization via decoupled background workers.

---

## Technical Stack
- **Runtime & Language**: Node.js & TypeScript
- **Framework**: Express.js
- **ORM**: TypeORM (with DataSource pattern)
- **Database**: PostgreSQL (v16)
- **Queue Backend**: Redis (self-managed, no BullMQ)
- **Auth**: JWT (access + refresh tokens) with Redis blacklisting
- **Testing (TDD)**: Jest & Supertest
- **Containerization**: Docker Compose (multi-service: API, workers, nginx, postgres, redis)
- **Validation**: Zod schemas

---

## Project Architecture

![Architecture Design](assets/ArchitectureDesign.png)

The system uses a **decoupled async worker architecture**. The Express API is kept lightweight — it validates requests, persists entities, and enqueues background jobs to Redis. Two standalone worker processes consume these jobs:

1. **Recommendation Worker** (`npm run worker`) — scores vendors using a multi-dimensional algorithm, writes results via the outbox pattern.
2. **AI Summary Worker** (`npm run ai-summary-worker`) — generates natural-language summaries of top recommendations using a mock LLM (swappable to OpenAI/Gemini). Runs through a circuit breaker for resilience.

Both workers scale independently via Docker Compose replicas. See [`docs/design_decisions.md`](docs/design_decisions.md) for full rationale.

---

## Database Design

Six entities mapped via TypeORM, all auto-synced (`synchronize: true`):

### Entity Relationship Diagram

```
User ───────────────────────────────────── (standalone, auth only)

Vendor ────1:N──── VendorDocument
  │
  │  category (string) — join key with WorkRequirement
  │  operatingLocation — used for proximity scoring
  │  rate — used for budget scoring
  │  rating — used for quality scoring
  │  documents[] — used for compliance scoring

WorkRequirement ────1:N──── RecommendationJob ────1:1──── AiSummaryEvent
```

### Core Entities

| Entity | Key Fields | Purpose |
|--------|-----------|---------|
| **User** | id, email (unique), name, password (select:false) | Authentication & identity |
| **Vendor** | id, name, category, rating, rate, operatingLocation, currentStatus | Vendor profiles with documents |
| **VendorDocument** | id, vendorId, documentType, status, expiryDate | Compliance documents per vendor |
| **WorkRequirement** | id, title, category, location, estimatedValue, priority | A job/project that needs vendor recommendations |
| **RecommendationJob** | id (UUID), workRequirementId, status, results (JSON), attempts | Tracks async scoring job lifecycle |
| **AiSummaryEvent** | id (UUID), workRequirementId, recommendationJobId, priority, payload (JSON), status | Outbox row for triggering AI summarization |

### RecommendationJob Status Lifecycle

```
PENDING → PROCESSING → SUMMARIZING → COMPLETED
                            └──(AI DLQ)→ COMPLETED (with error note)
```

`SUMMARIZING` is an intermediate state that tells clients: *"vendor scores are ready, AI summary is being generated"*. The job only reaches `COMPLETED` after the AI summary worker finishes.

---

## API Design

### Module Layout

| Module | Base Path | Auth | Description |
|--------|-----------|------|-------------|
| Health | `GET /health` | No | Liveness check |
| Users | `GET/POST/DELETE /users` | No | Simple CRUD |
| Auth | `POST /auth/{register,login,refresh,logout}` | Mixed | JWT-based auth with Redis blacklisting |
| Vendors | `GET/POST/PATCH/DELETE /vendors` | No | Vendor profiles + nested document CRUD |
| Work Requirements | `GET/POST/PATCH/DELETE /work-requirements` | No | Work requirement CRUD + async recommendations |

### Key Endpoints: Async Recommendation Flow

```
POST /work-requirements/:id/recommendations
  → 202 Accepted  { jobId, message }
  (Enqueues a background scoring job to Redis)

GET  /work-requirements/:id/recommendations
  → 200 OK  { status, jobId, results, error }
  (Poll for results — status is PENDING/PROCESSING/SUMMARIZING/COMPLETED)
```

The API returns **202 Accepted** immediately rather than blocking. Clients poll `GET .../recommendations` to retrieve results once the job reaches `COMPLETED`. Results include the top-50 scored vendors with per-dimension breakdowns and explanations.

### Validation

All inputs validated using **Zod schemas** via a reusable `validate` middleware.

---

## Recommendation Logic

### Scoring Dimensions (each 0–100)

| Dimension | Calculation |
|-----------|------------|
| **Rating** | `(vendor.rating / 5) × 100` |
| **Location** | Exact match = 100, same country = 50, other = 10 |
| **Documents** | `(compliant_count / total_docs) × 100`; no docs → neutral 50 |
| **Budget** | Within budget = 100, ≤20% over = 70, ≤50% over = 40, else = 10 |

### Dynamic Weights by Priority

| Priority | Rating | Location | Documents | Budget | Focus |
|----------|--------|----------|-----------|--------|-------|
| LOW | 15% | 40% | 15% | 30% | Cost & Proximity |
| MEDIUM | 20% | 30% | 20% | 30% | Balanced |
| HIGH | 30% | 25% | 30% | 15% | Quality |
| CRITICAL | 40% | 20% | 30% | 10% | Reliability |

### Final Score

```
score = ratingScore × ratingWeight +
        locationScore × locationWeight +
        documentScore × documentWeight +
        budgetScore × budgetWeight
```

Results are sorted descending by score, capped to top 50.

### Processing Details

- Vendors are queried using **keyset pagination** (`WHERE id > lastSeenId ... LIMIT 100`) to prevent OOM and maintain O(log N) query performance regardless of dataset size.
- Only **ACTIVE** vendors matching the same `category` as the work requirement are considered.
- A **stuck-job reconciler** runs every 30 seconds to detect and re-queue jobs stuck in `PROCESSING` for >5 minutes (covers worker crashes).

---

## AI Usage

### Outbox Pattern

When the recommendation worker finishes scoring, it wraps two writes in a single Postgres transaction:

1. Mark the `RecommendationJob` as `SUMMARIZING`
2. INSERT an `AiSummaryEvent` row (status = `PENDING`)

After the transaction commits, a best-effort Redis push notifies the AI Summary Worker. If Redis is down, a reconciler rescues orphaned `PENDING` events.

This guarantees either both writes succeed or neither does — no silent data loss.

### AI Summary Worker

- Runs as a completely independent process (`npm run ai-summary-worker`)
- Consumes priority queues in strict order: `CRITICAL → HIGH → MEDIUM → LOW`
- Inherits priority from the originating `WorkRequirement`

### Circuit Breaker

A classic 3-state circuit breaker protects against LLM API failures:

| State | Behavior |
|-------|----------|
| **CLOSED** | Normal — LLM calls pass through |
| **OPEN** | Fast-fail — no LLM call made; graceful fallback marks job COMPLETED with a note |
| **HALF_OPEN** | Recovery probe — one call allowed; success → CLOSED, failure → OPEN |

Threshold: 5 consecutive failures. Recovery timeout: 30 seconds.

### LLM Integration Point

The worker currently uses `mockLlmCall()` — a stub that sleeps 150ms and returns a structured placeholder summary. Replace the body with:

```typescript
const response = await openai.chat.completions.create({ ... });
return response.choices[0].message.content;
```

No other code changes needed. Set `MOCK_LLM_FAIL_RATE` env var (0.0–1.0) to simulate flaky LLM behavior and exercise the circuit breaker in development.

### Graceful Degradation

If the circuit breaker is OPEN or AI summarization permanently fails (max 3 retries), the `RecommendationJob` is still marked `COMPLETED` — clients can always access the scored vendor data. AI is an enhancement, not a blocker.

---

## Assumptions

1. **Category matching is the primary filter** — vendors and work requirements share a free-text `category` field; exact string equality determines vendor eligibility.
2. **Location granularity** — location is a free-text string. Proximity scoring uses exact match and country-level extraction (last comma-separated segment); no geocoding or lat/lng is used.
3. **Document compliance** — a document is "compliant" if its `status === 'VERIFIED'` and `expiryDate` is in the future. No partial verification scoring.
4. **Rate vs. Estimated Value** — `vendor.rate` is treated as a single flat cost; no hourly/daily/monthly rate distinctions. Budget comparison is straightforward numeric comparison.
5. **FIFO with priority** — within each priority tier, jobs are processed in FIFO order. No preemption or time-based scheduling within tiers.
6. **Synchronize schema** — TypeORM `synchronize: true` is used for development/TDD. Production would use explicit migrations.
7. **Worker scaling** — multiple workers can safely consume from the same Redis queue because `RPOP` is atomic. Stuck-job reconciler handles crash recovery.
8. **No rate limiting on AI API** — the circuit breaker handles transient failures, but no request-rate throttling is implemented (assumes LLM API key has sufficient quota).

---

## Trade-offs

| Dimension | Chosen Approach | Rationale | Alternative |
|-----------|----------------|-----------|-------------|
| **Scoring execution** | Async (Redis queue + background worker) | Keeps API responsive; avoids OOM on large vendor datasets; independent scaling | Synchronous inline scoring would block the event loop and crash under load |
| **Queue implementation** | Custom Redis lists + sorted sets | Zero external deps; mock-compatible (ioredis-mock for fast tests); full control over retry logic | BullMQ would add library weight and Lua script complexity |
| **Retry backoff** | Exponential backoff + jitter | Prevents thundering herd on database when many jobs retry simultaneously | Fixed-interval retry would cause coordinated load spikes |
| **Vendor pagination** | Keyset pagination (`id > lastSeenId`) | O(log N) performance regardless of offset; constant memory O(batchSize) | Offset pagination degrades significantly past ~500K records (full scan + discard) |
| **AI summary resilience** | Outbox pattern + circuit breaker + graceful degradation | At-least-once delivery; no distributed transactions; vendor data never blocked by AI failure | Direct inline AI call would create backpressure; no outbox could lose events on crash |
| **Status granularity** | 4-state lifecycle (PENDING → PROCESSING → SUMMARIZING → COMPLETED) | Clients see accurate pipeline position; `SUMMARIZING` distinguishes "scored but summarizing" from "fully done" | 3-state lifecycle would conflate "scoring finished" with "AI summary finished" |
| **Schema management** | `synchronize: true` | Fast dev iteration; no migration files to maintain during TDD | Explicit migrations are safer for production (no accidental DROP COLUMN) |
| **Mock LLM** | Replaceable stub with failure injection | Enables testing circuit breaker and full pipeline without real API keys or costs | Real API calls in tests would be slow, flaky, and expensive |

---

## Feature Checklist

| Feature | Status | Details |
|---------|--------|---------|
| Functional Requirements | ✓ Met | Work requirement CRUD, vendor CRUD with documents, async recommendation scoring, AI summarization |
| Edge Cases | ✓ Covered | Empty vendor catalogs, missing documents, vendor with no documents (neutral 50 score), exhausted retries, stuck jobs |
| Failure Modes | ✓ HA | Stuck-job reconciler (5min timeout), dead letter queues, circuit breaker for LLM, graceful degradation |
| Retry | ✓ Implemented | Exponential backoff (`min(30s, 1s × 2^attempt)`) + random jitter, max 3 attempts, then DLQ |
| Dead Letter Queue | ✓ Inbuilt | Separate Redis lists for recommendation (`queue:recommendations:dlq`) and AI summary (`queue:ai-summary:dlq`) with reprocess scripts |
| TDD | ✓ Done | Jest + Supertest; test suites for users, auth, vendors, vendor-documents, work-requirements, ai-summary, health |
| Stuck-Job Reconciler | ✓ Inbuilt | Periodic poller (every 30s) detects jobs stuck in `PROCESSING` >5min, re-queues or DLQs them |
| Observability | ✓ Done | Winston structured logging with request duration, worker job lifecycle logs, circuit breaker state transitions |
| Project Structure | ✓ Modular | Feature-based modules under `src/modules/` (users, auth, vendors, work-requirements, ai-summary, health), each with own routes/controllers/services/entities |
| Scalability | ✓ Done | Stateless API behind nginx load balancer; workers scale independently via Docker Compose replicas; keyset pagination prevents OOM at any dataset size |
| Authentication & Authorization | ✓ Scratched surface | JWT access/refresh token flow with Redis blacklisting. No RBAC or fine-grained authorization |
| In-Memory Cache | ✓ Redis | Redis used as both job queue backend and auth token blacklist store |
| Node.js Cluster | ✓ Done | Multi-replica deployment via Docker Compose (not `cluster` module — each container is a separate OS process) |
| Priority Queue | ✓ Implemented | 4 priority tiers (CRITICAL > HIGH > MEDIUM > LOW) using separate Redis lists per tier, polled in strict descending order |
| Rate Limiting | ✓ Queue-level | Backpressure managed at the queue level — workers pop jobs at their own pace; API enqueues instantly (sub-10ms) |
| Idempotency | ✓ Covered | Workers check job/event status before processing; already-`COMPLETED` jobs are skipped |
| Health Check | ✓ Covered | `GET /health` returns `{ "status": "ok" }` — used by Docker health checks and load balancer |
| Configuration & Secrets | ✓ Covered | `.env` file via `dotenv`; JWT secrets, DB creds, Redis host/port all externalized; `.env.example` provided |
| API Data Validation | ✓ Middleware | Reusable `validate` middleware using **Zod** schemas; applied per-route for body/params validation |

### Out of Scope

| Area | Reasoning |
|------|-----------|
| **API Versioning** | Not implemented — all routes are unversioned. Add `/v1/` prefix when needed |
| **API Gateway** | Not implemented — nginx acts as a reverse proxy / load balancer only |
| **SSO** | Not implemented — only local JWT auth is supported |
| **Email Verification on Registration** | Not implemented — users are created without email confirmation |
| **RBAC** | Not implemented — no role-based access control; all authenticated users have equal access |
| **Audit Trail** | Not implemented — recommendation job statuses are tracked but no full audit log of who triggered what |

---

## Getting Started

### 1. Prerequisites
- **Node.js** (v18+)
- **Docker** & **Docker Compose** (or Podman)

### 2. Install Dependencies
```bash
npm install
```

### 3. Start Infrastructure
```bash
docker compose up -d postgres redis
```
This starts PostgreSQL (port 5432) and Redis (port 6379). Also starts pgAdmin at `http://localhost:5050`.

### 4. Run Tests
```bash
npm test            # Once
npm run test:watch  # TDD mode
```

### 5. Start API Server
```bash
npm run dev
```
API available at `http://localhost:3000`.

### 6. Run Workers (separate terminals)
```bash
npm run worker:dev              # Recommendation scoring worker
npm run ai-summary-worker:dev   # AI summarization worker
```

### 7. Seed Database (optional)
```bash
npm run seed
```
Inserts 10 sample vendors (with documents) and 4 work requirements.

---

## Production Deployment

```bash
docker compose up --build -d
```

Starts all services with scaling:
- **api**: 2 replicas (behind nginx load balancer on port 3000)
- **worker**: 2 replicas
- **ai-summary-worker**: 2 replicas

Scale individually:
```bash
docker compose up -d --scale api=4 --scale worker=3 --scale ai-summary-worker=3
```

Requires `JWT_ACCESS_SECRET` and `JWT_REFRESH_SECRET` in `.env`.

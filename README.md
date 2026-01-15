# Basys Backend Engineer Assignment (PA System)

This repo contains a small PA (prior authorization) system:
- **API service** (`apps/api`): accepts PA requests + document uploads, enforces idempotency, and exposes audit + status endpoints.
- **Worker service** (`apps/worker`): consumes queued events and generates an evidence pack.
- **Postgres**: persists operational + audit data (plus document text in a dedicated schema).
- **Redis**: backs the job queue (BullMQ).

## How to run locally

### Prerequisites
- Docker Desktop (or Docker Engine) with `docker compose`
- Node.js 22+ (only needed if you want to run tests/build locally)

### Start the stack (recommended)
From repo root:

```bash
docker compose up -d --build
```

Endpoints:
- API health: `http://localhost:5000/health`
- Worker health: `http://localhost:5001/health`

### Run tests (uses Docker Compose)
From repo root:

```bash
npm test
```

### Optional: run the end-to-end smoke script (PowerShell)
From repo root (after `docker compose up ...`):

```powershell
.\smoke.ps1
```

## Example curl commands

> API uses global prefix **`/v1`** for business endpoints. **`/health`** is not prefixed.

### Health

```bash
curl -sS "http://localhost:5000/health"
curl -sS "http://localhost:5001/health"
```

### Create PA request

```bash
curl -sS -X POST "http://localhost:5000/v1/pa-requests"
```

### Upload a document (requires Idempotency-Key)

```bash
curl -sS -X POST "http://localhost:5000/v1/pa-requests/REPLACE_REQUEST_ID/documents" ^
  -H "Content-Type: application/json" ^
  -H "Idempotency-Key: idem-1" ^
  --data-raw "{\"text\":\"Dx: osteoarthritis\nPT tried\nX-ray shows joint space narrowing\nImpacts ADLs\"}"
```

Re-send with the **same** `Idempotency-Key` to verify idempotency (should return the same `document_id` and `deduped: true`):

```bash
curl -sS -X POST "http://localhost:5000/v1/pa-requests/REPLACE_REQUEST_ID/documents" ^
  -H "Content-Type: application/json" ^
  -H "Idempotency-Key: idem-1" ^
  --data-raw "{\"text\":\"Dx: osteoarthritis\nPT tried\nX-ray shows joint space narrowing\nImpacts ADLs\"}"
```

### Get PA request status + latest evidence pack

```bash
curl -sS "http://localhost:5000/v1/pa-requests/REPLACE_REQUEST_ID"
```

### List audit events by request

```bash
curl -sS "http://localhost:5000/v1/audit?request_id=REPLACE_REQUEST_ID"
```

### Trigger the retry/DLQ path (test hook)
Upload a document containing `SIMULATE_OCR_TIMEOUT` (the worker uses this string as a deterministic test hook to force a timeout/retry path):

```bash
curl -sS -X POST "http://localhost:5000/v1/pa-requests/REPLACE_REQUEST_ID/documents" ^
  -H "Content-Type: application/json" ^
  -H "Idempotency-Key: idem-dlq-1" ^
  --data-raw "{\"text\":\"SIMULATE_OCR_TIMEOUT\nDx: osteoarthritis\nPT tried\nX-ray shows joint space narrowing\nImpacts ADLs\"}"
```

Then poll audit for `JOB_DLQ`:

```bash
curl -sS "http://localhost:5000/v1/audit?request_id=REPLACE_REQUEST_ID"
```

## Architecture diagram (ASCII)

```
                         +-------------------+
                         |   Client (curl)   |
                         +---------+---------+
                                   |
                                   | HTTP (/v1/*)
                                   v
  +-------------------+    writes/reads     +----------------------+
  |  API (NestJS)     +-------------------->+ Postgres             |
  | - idempotency     |                     | - core.* (operational|
  | - audit events    |                     | - phi.* (documents)  |
  +---------+---------+                     +----------+-----------+
            |
            | enqueue job (BullMQ)
            v
       +----+----+         consumes jobs         +------------------+
       | Redis  |<------------------------------>+ Worker (NestJS)  |
       | (queue)|                                | - extraction     |
       +----+---+                                | - evidence pack  |
            |                                    +--------+---------+
            |                                             |
            +---------------------------------------------+
                           writes results/audit
```

## Key trade-offs (what was cut due to time)
- **No authn/authz**: all endpoints are open; in production this must be protected.
- **Document input is JSON text**: no multipart upload, no real OCR integration (the worker uses a deterministic test hook).
- **Minimal API surface / no OpenAPI**: no Swagger/OpenAPI spec generation or SDKs.
- **Simplified extraction**: evidence extraction is heuristic/regex-based, not ML, and is tuned to the assignment’s sample scenario.
- **Limited observability**: basic logging only; no metrics/traces/log redaction framework.

## Synthetic test note (from assignment PDF)

Use this note text for local testing:

```
Clinical note (synthetic)
Patient: John Doe
Dx: Knee pain, suspected osteoarthritis.
Imaging: X-ray shows joint space narrowing and osteophytes.
Therapy: Trial of NSAIDs for 3 weeks. No documented physical therapy.
Function: Difficulty climbing stairs; cannot walk > 1 block; ADLs impacted.
Plan: Requesting total knee arthroplasty.
```

**Expected outcome**:
- With the policy implemented here (**PT OR NSAIDs** counts as conservative therapy), this should typically evaluate to **APPROVE** (because NSAIDs + imaging + OA + ADL limitation are present).
- If you choose a stricter interpretation (e.g., require PT specifically), document that and expect **NEEDS_MORE_INFO**.

## Production hardening plan (high-level)
- **Security**
  - Add authn/authz (JWT or mTLS), rate limiting, request size limits, and WAF rules.
  - Move secrets to a secrets manager; rotate credentials; enforce least privilege DB roles.
  - Encrypt PHI at rest (KMS) + in transit (TLS); implement data retention policies.
- **Reliability**
  - Add structured logging with PHI redaction guarantees and correlation IDs everywhere.
  - Add SLOs + alerts; introduce metrics (queue depth, retries, DLQ rate, latency).
  - Improve job idempotency + exactly-once semantics (dedupe keys at queue level).
- **Scalability**
  - Scale workers horizontally; tune BullMQ concurrency/backoff.
  - Add DB indexes and query plans review; connection pooling limits per service.
- **Operability**
  - Health/readiness checks that validate DB/Redis connectivity.
  - Explicit migrations tooling + CI gate; safe rollbacks; blue/green deployments.
  - Add OpenAPI + contract tests; expand integration tests; add fuzz tests for input.


# AI-first development evidence

This document captures how AI assistance was used while building this assignment, along with what was accepted/rejected and why.

## Tools used
- **Cursor**: primary IDE and AI agent/chat for code navigation and generation.
- **LLM (ChatGPT via Cursor)**: used for drafting endpoints, migrations strategy, queue flow, and writing docs.
- **Terminal tools**: `npm run build`, `npm test`, and Docker Compose commands (for local verification when Docker is available).

## Most important prompts used (3–5)
1. Generate basic NestJS controller and service scaffolding for a create-request and document-upload flow .
2. Create a Postman collection (with all failed scenarios too) + smoke script that exercises: health, create request, idempotent upload, status fetch, audit listing, and DLQ simulation.
3. Design a DB schema that separates operational data from PHI-like document text, and supports idempotency + audit trail.
4. Implement the async pipeline stages (OCR mock → evidence extraction with line-number citations → policy eval → evidence pack persistence). Make the extraction output schema-validated and ensure failures are classified retryable vs non-retryable.
5. Integrate All pipeline logic with workers

## What was accepted/rejected (and why)
- **Accepted**
  - **DB-level idempotency** (unique constraint on `(scope, request_id, idempotency_key)`): simplest reliable dedupe mechanism across multiple API replicas.
  - **Advisory lock for migrations**: prevents API + worker from racing on startup while keeping migrations simple.
  - **Queue-backed worker (BullMQ)**: clean separation between request ingestion and background processing.
  - **Append-only audit events**: easy to reason about and query without mutating history.

- **Rejected**
  - **Logging raw document text**: rejected to avoid leaking PHI; logs/audit should store metadata only.
  - **AI-generated end-to-end logics**: Not used. All pipeline logic (OCR simulation, extraction rules, policy checks, retries, DLQ handling) was implemented manually.
  - **“Just retry forever”** job strategy: rejected; instead use bounded retries + DLQ visibility for failed jobs.

## One example of an AI suggestion I corrected
An early suggestion was to “log the uploaded document text to help debugging.”
Resturctuing the queue.module.ts of 600 lines into separate files
Storing Job status of each process in db

**Correction made**:
- Avoid logging raw document text entirely (treat it as PHI-like).
- Only write non-sensitive metadata to `core.audit_events` and `core.jobs` (e.g., request/document IDs, trace IDs, error codes/messages).

**Why**:
- Prevents accidental PHI exposure via logs/audit tables.
- Aligns with production expectations where logs are widely accessible and retained.


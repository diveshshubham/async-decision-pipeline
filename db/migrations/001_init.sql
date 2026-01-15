-- Core vs PHI logical separation
CREATE SCHEMA IF NOT EXISTS core;
CREATE SCHEMA IF NOT EXISTS phi;

-- Track applied migrations
CREATE TABLE IF NOT EXISTS core.schema_migrations (
  id TEXT PRIMARY KEY,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Requests (operational)
CREATE TABLE IF NOT EXISTS core.pa_requests (
  id UUID PRIMARY KEY,
  status TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Documents (treated as PHI-like; never log raw text)
CREATE TABLE IF NOT EXISTS phi.documents (
  id UUID PRIMARY KEY,
  request_id UUID NOT NULL REFERENCES core.pa_requests(id) ON DELETE CASCADE,
  text TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_documents_request_id ON phi.documents(request_id);

-- Idempotency keys enforced at DB-level
CREATE TABLE IF NOT EXISTS core.idempotency_keys (
  id UUID PRIMARY KEY,
  scope TEXT NOT NULL,
  request_id UUID NOT NULL REFERENCES core.pa_requests(id) ON DELETE CASCADE,
  idempotency_key TEXT NOT NULL,
  response_fingerprint TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (scope, request_id, idempotency_key)
);

-- Jobs for auditability + DLQ visibility
CREATE TABLE IF NOT EXISTS core.jobs (
  id UUID PRIMARY KEY,
  bullmq_job_id TEXT NOT NULL,
  queue TEXT NOT NULL,
  name TEXT NOT NULL,
  request_id UUID NOT NULL REFERENCES core.pa_requests(id) ON DELETE CASCADE,
  document_id UUID NULL REFERENCES phi.documents(id) ON DELETE SET NULL,
  trace_id TEXT NOT NULL,
  status TEXT NOT NULL,
  attempts_made INT NOT NULL DEFAULT 0,
  last_error_code TEXT NULL,
  last_error_message TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_jobs_request_id ON core.jobs(request_id);
CREATE INDEX IF NOT EXISTS idx_jobs_trace_id ON core.jobs(trace_id);

-- Append-only audit trail (no raw document text)
CREATE TABLE IF NOT EXISTS core.audit_events (
  id UUID PRIMARY KEY,
  request_id UUID NOT NULL REFERENCES core.pa_requests(id) ON DELETE CASCADE,
  document_id UUID NULL REFERENCES phi.documents(id) ON DELETE SET NULL,
  trace_id TEXT NOT NULL,
  event_type TEXT NOT NULL,
  event_body JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_audit_request_id ON core.audit_events(request_id);


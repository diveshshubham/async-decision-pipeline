CREATE TABLE IF NOT EXISTS phi.extracted_evidence (
  id UUID PRIMARY KEY,
  document_id UUID NOT NULL REFERENCES phi.documents(id) ON DELETE CASCADE,
  trace_id TEXT NOT NULL,
  evidence JSONB NOT NULL,
  citations JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (document_id)
);

CREATE TABLE IF NOT EXISTS phi.evidence_packs (
  id UUID PRIMARY KEY,
  request_id UUID NOT NULL REFERENCES core.pa_requests(id) ON DELETE CASCADE,
  document_id UUID NOT NULL REFERENCES phi.documents(id) ON DELETE CASCADE,
  trace_id TEXT NOT NULL,
  decision TEXT NOT NULL,
  missing_fields JSONB NULL,
  explanation TEXT NOT NULL,
  metadata JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (document_id)
);


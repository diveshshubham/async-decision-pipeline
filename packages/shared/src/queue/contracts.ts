export const EVENT_DOCUMENT_UPLOADED = "DocumentUploaded" as const;

export type DocumentUploadedEvent = {
  event_name: typeof EVENT_DOCUMENT_UPLOADED;
  request_id: string; // UUID
  document_id: string; // UUID
  idempotency_key: string;
  trace_id: string;
  occurred_at: string; // ISO timestamp
};


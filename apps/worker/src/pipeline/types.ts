export type BaseJobPayload = {
  request_id: string;
  document_id: string;
  trace_id: string;
  // ISO timestamp from the initial API event; used for end-to-end latency metrics.
  occurred_at: string;
};

export type OcrJobPayload = BaseJobPayload;
export type ExtractJobPayload = BaseJobPayload;
export type PolicyJobPayload = BaseJobPayload;

export type PackJobPayload = BaseJobPayload & {
  decision: "APPROVE" | "NEEDS_MORE_INFO";
  missing_fields: string[];
  explanation: string;
};

export type EvidenceField<T> = {
  value: T | null;
  // Line number in the input text. 0 means "not found".
  source_line: number;
};

export type ExtractedEvidence = {
  diagnosis: EvidenceField<string>;
  conservative_therapy_attempted: EvidenceField<boolean>;
  conservative_therapy_what: EvidenceField<string[]>;
  imaging_evidence_present: EvidenceField<boolean>;
  functional_limitation_impacts_adls: EvidenceField<boolean>;
  functional_limitation_summary: EvidenceField<string>;
  missing_information: string[];
};


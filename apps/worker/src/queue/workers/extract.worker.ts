import type { Logger } from "@nestjs/common";
import { Worker, type Queue } from "bullmq";
import type IORedis from "ioredis";
import type { Pool } from "pg";
import Ajv from "ajv";
import addFormats from "ajv-formats";
import { setTimeout as sleep } from "timers/promises";
import { randomUUID } from "crypto";
import { JOB_EXTRACT, JOB_POLICY, QUEUE_PA_EXTRACT, QUEUE_PA_POLICY } from "../queue.constants";
import type { ExtractJobPayload, ExtractedEvidence, PolicyJobPayload } from "../../pipeline/types";
import { NonRetryableStageError, RetryableStageError } from "../../pipeline/errors";
import { extractedEvidenceJsonSchema } from "../../pipeline/schema/evidence.schema";
import { extractEvidenceFromText } from "../../pipeline/extract/extractor";
import { enforceExtractRateLimit, sanitizeLogData } from "../queue.utils";
import { upsertCoreJob } from "../job-tracker";

export function createExtractWorker(params: {
  connection: IORedis;
  pool: Pool;
  logger: Logger;
  qPolicy: Queue;
  concurrency: number;
}) {
  const { connection, pool, logger, qPolicy, concurrency } = params;

  const ajv = new Ajv({ allErrors: true, strict: true });
  addFormats(ajv);
  const validateEvidence = ajv.compile(extractedEvidenceJsonSchema);

  return new Worker(
    QUEUE_PA_EXTRACT,
    async (job) => {
      const data = job.data as ExtractJobPayload;
      const stage = "extract";
      logger.log({ msg: "stage_start", stage, attempt: job.attemptsMade + 1, ...sanitizeLogData(data), job_id: job.id });

      await upsertCoreJob(pool, {
        bullmq_job_id: String(job.id),
        queue: QUEUE_PA_EXTRACT,
        name: job.name,
        request_id: data.request_id,
        document_id: data.document_id ?? null,
        trace_id: data.trace_id,
        status: "RUNNING",
        attempts_made: job.attemptsMade + 1,
        last_error_code: null,
        last_error_message: null,
      });

      const res = await pool.query("SELECT text, request_id FROM phi.documents WHERE id = $1", [data.document_id]);
      if (!res.rowCount) throw new NonRetryableStageError("DOCUMENT_NOT_FOUND", "Document not found");
      const text: string = String(res.rows[0].text);

      // External rate limit simulation hook (FOR TESTING ONLY)
      // - Put `SIMULATE_EXTRACT_RATE_LIMIT_ALWAYS` in the document to deterministically force a retry->DLQ path.
      // - Or set EXTRACT_RATE_LIMIT_RPS to reject >N RPS under concurrency/load.
      if (text.includes("SIMULATE_EXTRACT_RATE_LIMIT_ALWAYS")) {
        throw new RetryableStageError("RATE_LIMIT", "External extractor rate limited (forced)");
      }
      enforceExtractRateLimit();
      const latencyMs = Number(process.env.EXTRACT_LATENCY_MS ?? 0);
      if (Number.isFinite(latencyMs) && latencyMs > 0) await sleep(latencyMs);

      const evidence: ExtractedEvidence = extractEvidenceFromText(text);
      const ok = validateEvidence(evidence);
      if (!ok) {
        const err = new RetryableStageError("EVIDENCE_SCHEMA_INVALID", "Extracted evidence failed schema validation");
        (err as any).details = validateEvidence.errors;
        throw err;
      }

      const citations = {
        diagnosis: evidence.diagnosis.source_line,
        conservative_therapy_attempted: evidence.conservative_therapy_attempted.source_line,
        conservative_therapy_what: evidence.conservative_therapy_what.source_line,
        imaging_evidence_present: evidence.imaging_evidence_present.source_line,
        functional_limitation_impacts_adls: evidence.functional_limitation_impacts_adls.source_line,
        functional_limitation_summary: evidence.functional_limitation_summary.source_line,
      };

      await pool.query(
        `INSERT INTO phi.extracted_evidence (id, document_id, trace_id, evidence, citations)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (document_id) DO UPDATE
           SET trace_id = EXCLUDED.trace_id,
               evidence = EXCLUDED.evidence,
               citations = EXCLUDED.citations`,
        [randomUUID(), data.document_id, data.trace_id, evidence, citations],
      );

      await qPolicy.add(JOB_POLICY, data as PolicyJobPayload, {
        jobId: `${data.document_id}__policy`,
        attempts: 3,
        backoff: { type: "exponential", delay: 1000 },
        removeOnComplete: 1000,
        removeOnFail: 1000,
      });

      await upsertCoreJob(pool, {
        bullmq_job_id: `${data.document_id}__policy`,
        queue: QUEUE_PA_POLICY,
        name: JOB_POLICY,
        request_id: data.request_id,
        document_id: data.document_id ?? null,
        trace_id: data.trace_id,
        status: "ENQUEUED",
        attempts_made: 0,
        last_error_code: null,
        last_error_message: null,
      });

      logger.log({ msg: "stage_success", stage, ...sanitizeLogData(data), job_id: job.id });
    },
    { connection, concurrency },
  );
}


import type { Logger } from "@nestjs/common";
import { Worker } from "bullmq";
import type IORedis from "ioredis";
import type { Pool } from "pg";
import { randomUUID } from "crypto";
import { QUEUE_PA_PACK } from "../queue.constants";
import type { PackJobPayload } from "../../pipeline/types";
import { RetryableStageError } from "../../pipeline/errors";
import { sanitizeLogData } from "../queue.utils";
import { upsertCoreJob } from "../job-tracker";
import { recordEndToEndLatencyMs } from "../../metrics/metrics";

export function createPackWorker(params: {
  connection: IORedis;
  pool: Pool;
  logger: Logger;
  concurrency: number;
}) {
  const { connection, pool, logger, concurrency } = params;

  return new Worker(
    QUEUE_PA_PACK,
    async (job) => {
      const data = job.data as PackJobPayload;
      const stage = "pack";
      logger.log({ msg: "stage_start", stage, attempt: job.attemptsMade + 1, ...sanitizeLogData(data), job_id: job.id });

      await upsertCoreJob(pool, {
        bullmq_job_id: String(job.id),
        queue: QUEUE_PA_PACK,
        name: job.name,
        request_id: data.request_id,
        document_id: data.document_id ?? null,
        trace_id: data.trace_id,
        status: "RUNNING",
        attempts_made: job.attemptsMade + 1,
        last_error_code: null,
        last_error_message: null,
      });

      const ev = await pool.query("SELECT evidence, citations FROM phi.extracted_evidence WHERE document_id = $1", [
        data.document_id,
      ]);
      if (!ev.rowCount) throw new RetryableStageError("EVIDENCE_NOT_FOUND", "Extracted evidence not found yet");

      const metadata = {
        trace_id: data.trace_id,
        attempts_made: job.attemptsMade + 1,
        started_at_ms: job.timestamp,
        finished_at_ms: Date.now(),
      };
      const endToEndMs = Date.now() - Date.parse(data.occurred_at);
      recordEndToEndLatencyMs(endToEndMs);

      // IMPORTANT:
      // node-postgres serializes JS arrays as Postgres array literals (e.g. {"a","b"}),
      // which is NOT valid JSON. Our `missing_fields` column is JSONB, so we must
      // explicitly serialize the array to JSON text.
      const missingFieldsJson = JSON.stringify(data.missing_fields ?? []);

      await pool.query(
        `INSERT INTO phi.evidence_packs
           (id, request_id, document_id, trace_id, decision, missing_fields, explanation, metadata)
         VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7,$8::jsonb)
         ON CONFLICT (document_id) DO UPDATE
           SET trace_id = EXCLUDED.trace_id,
               decision = EXCLUDED.decision,
               missing_fields = EXCLUDED.missing_fields,
               explanation = EXCLUDED.explanation,
               metadata = EXCLUDED.metadata`,
        [
          randomUUID(),
          data.request_id,
          data.document_id,
          data.trace_id,
          data.decision,
          missingFieldsJson,
          data.explanation,
          metadata,
        ],
      );

      const newStatus = data.decision === "APPROVE" ? "COMPLETED" : "NEEDS_MORE_INFO";
      await pool.query("UPDATE core.pa_requests SET status = $2, updated_at = now() WHERE id = $1", [
        data.request_id,
        newStatus,
      ]);

      await pool.query(
        "INSERT INTO core.audit_events (id, request_id, document_id, trace_id, event_type, event_body) VALUES ($1,$2,$3,$4,$5,$6)",
        [
          randomUUID(),
          data.request_id,
          data.document_id,
          data.trace_id,
          "EVIDENCE_PACK_CREATED",
          {
            decision: data.decision,
            missing_fields: data.missing_fields,
            stage: "pack",
          },
        ],
      );

      logger.log({ msg: "stage_success", stage, ...sanitizeLogData(data), job_id: job.id });
    },
    { connection, concurrency },
  );
}


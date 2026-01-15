import type { Logger } from "@nestjs/common";
import { Worker, type Queue } from "bullmq";
import type IORedis from "ioredis";
import type { Pool } from "pg";
import type { DocumentUploadedEvent } from "@basys/shared";
import { JOB_DOCUMENT_UPLOADED, JOB_OCR, QUEUE_PA_EVENTS, QUEUE_PA_OCR } from "../queue.constants";
import type { OcrJobPayload } from "../../pipeline/types";
import { upsertCoreJob } from "../job-tracker";

export function createEventsWorker(params: {
  connection: IORedis;
  pool: Pool;
  logger: Logger;
  qOcr: Queue;
  concurrency: number;
}) {
  const { connection, pool, logger, qOcr, concurrency } = params;

  return new Worker(
    QUEUE_PA_EVENTS,
    async (job) => {
      logger.log({
        msg: "received_event",
        queue: QUEUE_PA_EVENTS,
        name: job.name,
        job_id: job.id,
      });

      if (job.name !== JOB_DOCUMENT_UPLOADED) {
        logger.warn({ msg: "unknown_job_name", name: job.name });
        return;
      }

      const payload = job.data as DocumentUploadedEvent;

      // Track this job (created by API) as it runs.
      await upsertCoreJob(pool, {
        bullmq_job_id: String(job.id),
        queue: QUEUE_PA_EVENTS,
        name: job.name,
        request_id: payload.request_id,
        document_id: payload.document_id ?? null,
        trace_id: payload.trace_id,
        status: "RUNNING",
        attempts_made: job.attemptsMade + 1,
        last_error_code: null,
        last_error_message: null,
      });

      const ocrPayload: OcrJobPayload = {
        request_id: payload.request_id,
        document_id: payload.document_id,
        trace_id: payload.trace_id,
        occurred_at: payload.occurred_at,
      };

      // Idempotent enqueue: deterministic jobId per stage+document.
      try {
        await qOcr.add(JOB_OCR, ocrPayload, {
          jobId: `${payload.document_id}__ocr`,
          attempts: 3,
          backoff: { type: "exponential", delay: 1000 },
          removeOnComplete: 1000,
          removeOnFail: 1000,
        });

        await upsertCoreJob(pool, {
          bullmq_job_id: `${payload.document_id}__ocr`,
          queue: QUEUE_PA_OCR,
          name: JOB_OCR,
          request_id: payload.request_id,
          document_id: payload.document_id ?? null,
          trace_id: payload.trace_id,
          status: "ENQUEUED",
          attempts_made: 0,
          last_error_code: null,
          last_error_message: null,
        });
      } catch (e) {
        const message = e instanceof Error ? e.message : String(e);
        if (/already exists/i.test(message)) {
          // Duplicate enqueue is fine under at-least-once delivery.
          logger.warn({ msg: "ocr_enqueue_deduped", document_id: payload.document_id });
          return;
        }
        logger.error({ msg: "ocr_enqueue_failed", document_id: payload.document_id, error: message });
        throw e;
      }
    },
    { connection, concurrency },
  );
}


import type { Logger } from "@nestjs/common";
import { Worker, type Queue } from "bullmq";
import type IORedis from "ioredis";
import type { Pool } from "pg";
import { setTimeout as sleep } from "timers/promises";
import { JOB_EXTRACT, JOB_OCR, QUEUE_PA_EXTRACT, QUEUE_PA_OCR } from "../queue.constants";
import type { ExtractJobPayload, OcrJobPayload } from "../../pipeline/types";
import { NonRetryableStageError, RetryableStageError } from "../../pipeline/errors";
import { sanitizeLogData } from "../queue.utils";
import { upsertCoreJob } from "../job-tracker";

export function createOcrWorker(params: {
  connection: IORedis;
  pool: Pool;
  logger: Logger;
  qExtract: Queue;
  concurrency: number;
}) {
  const { connection, pool, logger, qExtract, concurrency } = params;

  return new Worker(
    QUEUE_PA_OCR,
    async (job) => {
      const data = job.data as OcrJobPayload;
      const stage = "ocr";
      logger.log({ msg: "stage_start", stage, attempt: job.attemptsMade + 1, ...sanitizeLogData(data), job_id: job.id });

      await upsertCoreJob(pool, {
        bullmq_job_id: String(job.id),
        queue: QUEUE_PA_OCR,
        name: job.name,
        request_id: data.request_id,
        document_id: data.document_id ?? null,
        trace_id: data.trace_id,
        status: "RUNNING",
        attempts_made: job.attemptsMade + 1,
        last_error_code: null,
        last_error_message: null,
      });

      const timeoutMs = Number(process.env.OCR_TIMEOUT_MS ?? 2500);
      const docPromise = (async () => {
        const res = await pool.query("SELECT text FROM phi.documents WHERE id = $1", [data.document_id]);
        // FOR TESTING ONLY
        if (res.rowCount) {
          // Test hook (PHI-safe): if the stored text contains this marker, force a timeout.
          // This enables the retry->DLQ test without logging the text.
          const t = String(res.rows[0].text);
          if (t.includes("SIMULATE_OCR_TIMEOUT")) {
            await sleep(timeoutMs + 100);
          }
        }
        return res;
      })();
      const timeoutPromise = new Promise<never>((_, reject) =>
        setTimeout(() => reject(new RetryableStageError("OCR_TIMEOUT", "OCR timed out")), timeoutMs),
      );

      let text: string;
      try {
        const res = await Promise.race([docPromise, timeoutPromise]);
        if (!res.rowCount) throw new NonRetryableStageError("DOCUMENT_NOT_FOUND", "Document not found");
        text = String(res.rows[0].text);
      } catch (e) {
        // Never log raw text.
        logger.error({
          msg: "stage_error",
          stage,
          ...sanitizeLogData(data),
          job_id: job.id,
          error: String((e as any)?.code ?? (e as any)?.message ?? e),
        });
        throw e;
      }

      // OCR is mocked: we just validate we got non-empty text and move on.
      if (!text.trim()) throw new NonRetryableStageError("EMPTY_DOCUMENT", "Document text is empty");

      const next: ExtractJobPayload = data;
      await qExtract.add(JOB_EXTRACT, next, {
        jobId: `${data.document_id}__extract`,
        attempts: 3,
        backoff: { type: "exponential", delay: 1000 },
        removeOnComplete: 1000,
        removeOnFail: 1000,
      });

      await upsertCoreJob(pool, {
        bullmq_job_id: `${data.document_id}__extract`,
        queue: QUEUE_PA_EXTRACT,
        name: JOB_EXTRACT,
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


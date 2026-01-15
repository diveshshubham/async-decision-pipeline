import type { Worker } from "bullmq";
import type { Pool } from "pg";
import { errorInfo, upsertCoreJob } from "./job-tracker";
import { recordFailure, recordJobProcessed, recordRetry } from "../metrics/metrics";

export type DlqAuditFn = (params: {
  request_id?: string;
  document_id?: string;
  trace_id?: string;
  stage: string;
  job_id: string | number | undefined;
  error: unknown;
}) => Promise<void>;

export function attachJobLifecycleHooks(params: {
  pool: Pool;
  stage: string;
  queueName: string;
  worker: Worker | undefined;
  auditDlq: DlqAuditFn;
}) {
  const { pool, stage, queueName, worker, auditDlq } = params;
  if (!worker) return;

  worker.on("completed", async (job) => {
    if (!job) return;
    recordJobProcessed();
    const d: any = job.data ?? {};
    await upsertCoreJob(pool, {
      bullmq_job_id: String(job.id),
      queue: queueName,
      name: job.name,
      request_id: d.request_id,
      document_id: d.document_id ?? null,
      trace_id: d.trace_id,
      status: "COMPLETED",
      attempts_made: job.attemptsMade + 1,
      last_error_code: null,
      last_error_message: null,
    }).catch(() => undefined);
  });

  worker.on("failed", async (job, err) => {
    if (!job) return;
    const attempts = job.opts.attempts ?? 1;
    const isFinal = job.attemptsMade + 1 >= attempts;
    if (isFinal) recordFailure();
    else recordRetry();
    const d: any = job.data ?? {};
    const info = errorInfo(err);

    await upsertCoreJob(pool, {
      bullmq_job_id: String(job.id),
      queue: queueName,
      name: job.name,
      request_id: d.request_id,
      document_id: d.document_id ?? null,
      trace_id: d.trace_id,
      status: isFinal ? "DLQ" : "RETRYING",
      attempts_made: job.attemptsMade + 1,
      last_error_code: info.code,
      last_error_message: info.message,
    }).catch(() => undefined);

    if (!isFinal) return;
    await auditDlq({
      request_id: d.request_id,
      document_id: d.document_id,
      trace_id: d.trace_id,
      stage,
      job_id: job.id,
      error: err,
    }).catch(() => undefined);
  });
}


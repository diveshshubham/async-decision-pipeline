import type { Pool } from "pg";
import { randomUUID } from "crypto";

export type CoreJobStatus = "ENQUEUED" | "RUNNING" | "COMPLETED" | "RETRYING" | "DLQ";

export function errorInfo(err: unknown): { code: string | null; message: string | null } {
  const code = (err as any)?.code;
  const msg = err instanceof Error ? err.message : err == null ? null : String(err);
  return {
    code: typeof code === "string" ? code : null,
    message: msg ? msg.slice(0, 500) : null,
  };
}

export async function upsertCoreJob(
  pool: Pool,
  params: {
    bullmq_job_id: string;
    queue: string;
    name: string;
    request_id: string;
    document_id: string | null;
    trace_id: string;
    status: CoreJobStatus;
    attempts_made: number;
    last_error_code: string | null;
    last_error_message: string | null;
  },
) {
  await pool.query(
    `INSERT INTO core.jobs
       (id, bullmq_job_id, queue, name, request_id, document_id, trace_id, status, attempts_made, last_error_code, last_error_message, updated_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,now())
     ON CONFLICT (queue, bullmq_job_id) DO UPDATE
       SET status = EXCLUDED.status,
           attempts_made = EXCLUDED.attempts_made,
           last_error_code = EXCLUDED.last_error_code,
           last_error_message = EXCLUDED.last_error_message,
           updated_at = now()`,
    [
      randomUUID(),
      params.bullmq_job_id,
      params.queue,
      params.name,
      params.request_id,
      params.document_id,
      params.trace_id,
      params.status,
      params.attempts_made,
      params.last_error_code,
      params.last_error_message,
    ],
  );
}


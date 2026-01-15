import type { Logger } from "@nestjs/common";
import { Worker, type Queue } from "bullmq";
import type IORedis from "ioredis";
import type { Pool } from "pg";
import { JOB_PACK, JOB_POLICY, QUEUE_PA_PACK, QUEUE_PA_POLICY } from "../queue.constants";
import type { ExtractedEvidence, PackJobPayload, PolicyJobPayload } from "../../pipeline/types";
import { RetryableStageError } from "../../pipeline/errors";
import { sanitizeLogData } from "../queue.utils";
import { upsertCoreJob } from "../job-tracker";

export function createPolicyWorker(params: {
  connection: IORedis;
  pool: Pool;
  logger: Logger;
  qPack: Queue;
  concurrency: number;
}) {
  const { connection, pool, logger, qPack, concurrency } = params;

  return new Worker(
    QUEUE_PA_POLICY,
    async (job) => {
      const data = job.data as PolicyJobPayload;
      const stage = "policy";
      logger.log({ msg: "stage_start", stage, attempt: job.attemptsMade + 1, ...sanitizeLogData(data), job_id: job.id });

      await upsertCoreJob(pool, {
        bullmq_job_id: String(job.id),
        queue: QUEUE_PA_POLICY,
        name: job.name,
        request_id: data.request_id,
        document_id: data.document_id ?? null,
        trace_id: data.trace_id,
        status: "RUNNING",
        attempts_made: job.attemptsMade + 1,
        last_error_code: null,
        last_error_message: null,
      });

      const res = await pool.query("SELECT evidence FROM phi.extracted_evidence WHERE document_id = $1", [data.document_id]);
      if (!res.rowCount) throw new RetryableStageError("EVIDENCE_NOT_FOUND", "Extracted evidence not found yet");

      const evidence = res.rows[0].evidence as ExtractedEvidence;

      const missing: string[] = [];
      const dxOk = evidence.diagnosis.value === "osteoarthritis";
      if (!dxOk) missing.push("diagnosis");

      const imagingOk = evidence.imaging_evidence_present.value === true;
      if (!imagingOk) missing.push("imaging_evidence_present");

      const therapyOk =
        evidence.conservative_therapy_attempted.value === true &&
        Array.isArray(evidence.conservative_therapy_what.value) &&
        evidence.conservative_therapy_what.value.some((x) => ["PT", "NSAIDs"].includes(x));
      if (!therapyOk) missing.push("conservative_therapy_attempted");

      const adlOk = evidence.functional_limitation_impacts_adls.value === true;
      if (!adlOk) missing.push("functional_limitation_impacts_adls");

      const decision: PackJobPayload["decision"] = missing.length ? "NEEDS_MORE_INFO" : "APPROVE";
      const explanation =
        decision === "APPROVE"
          ? "Meets TKA policy: osteoarthritis diagnosis, imaging evidence, conservative therapy (PT/NSAIDs), and ADL-impacting functional limitation."
          : `Missing required elements for TKA policy: ${missing.join(", ")}.`;

      const next: PackJobPayload = { ...data, decision, missing_fields: missing, explanation };

      await qPack.add(JOB_PACK, next, {
        jobId: `${data.document_id}__pack`,
        attempts: 3,
        backoff: { type: "exponential", delay: 1000 },
        removeOnComplete: 1000,
        removeOnFail: 1000,
      });

      await upsertCoreJob(pool, {
        bullmq_job_id: `${data.document_id}__pack`,
        queue: QUEUE_PA_PACK,
        name: JOB_PACK,
        request_id: data.request_id,
        document_id: data.document_id ?? null,
        trace_id: data.trace_id,
        status: "ENQUEUED",
        attempts_made: 0,
        last_error_code: null,
        last_error_message: null,
      });

      logger.log({ msg: "stage_success", stage, ...sanitizeLogData(data), job_id: job.id, decision });
    },
    { connection, concurrency },
  );
}


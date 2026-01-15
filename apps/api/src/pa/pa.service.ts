import { BadRequestException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import { randomUUID } from "crypto";
import type { Pool } from "pg";
import { PG_POOL } from "../db/db.module";
import { PA_EVENTS_QUEUE } from "../queue/queue.module";
import type { Queue } from "bullmq";
import { JOB_DOCUMENT_UPLOADED } from "../queue/queue.constants";
import { EVENT_DOCUMENT_UPLOADED, type DocumentUploadedEvent } from "@basys/shared";

type UploadDocumentInput = {
  requestId: string;
  idempotencyKey?: string;
  actor?: string;
  text?: string;
};

@Injectable()
export class PaService {
  constructor(
    @Inject(PG_POOL) private readonly pgContainer: { pool: Pool },
    @Inject(PA_EVENTS_QUEUE) private readonly queueContainer: { queue: Queue },
  ) {}

  async createRequest(input?: { actor?: string }) {
    const id = randomUUID();
    await this.pgContainer.pool.query(
      "INSERT INTO core.pa_requests (id, status) VALUES ($1, $2)",
      [id, "CREATED"],
    );
    const actor = input?.actor ?? "anonymous";
    await this.pgContainer.pool.query(
      "INSERT INTO core.audit_events (id, request_id, document_id, trace_id, event_type, event_body) VALUES ($1,$2,$3,$4,$5,$6)",
      [randomUUID(), id, null, randomUUID(), "PA_REQUEST_CREATED", { actor }],
    );
    return { id };
  }

  async uploadDocument(input: UploadDocumentInput) {
    const { requestId, idempotencyKey, text } = input;
    if (!idempotencyKey) throw new BadRequestException("Idempotency-Key header is required");
    if (!text || typeof text !== "string") throw new BadRequestException("body.text is required");

    const actor = input.actor ?? "anonymous";
    const traceId = randomUUID();
    const pool = this.pgContainer.pool;
    const client = await pool.connect();

    try {
      await client.query("BEGIN");

      const req = await client.query("SELECT id FROM core.pa_requests WHERE id = $1", [requestId]);
      if (!req.rowCount) throw new NotFoundException("PA request not found");

      // Idempotency: if key exists, return the same document_id and do NOT enqueue.
      const scope = "DOCUMENT_UPLOAD";
      const existing = await client.query(
        `SELECT response_fingerprint
           FROM core.idempotency_keys
          WHERE scope = $1 AND request_id = $2 AND idempotency_key = $3`,
        [scope, requestId, idempotencyKey],
      );
      if (existing.rowCount) {
        await client.query("COMMIT");
        return { request_id: requestId, document_id: existing.rows[0].response_fingerprint, deduped: true };
      }

      const documentId = randomUUID();
      await client.query(
        "INSERT INTO phi.documents (id, request_id, text) VALUES ($1, $2, $3)",
        [documentId, requestId, text],
      );

      await client.query("UPDATE core.pa_requests SET status = $2, updated_at = now() WHERE id = $1", [
        requestId,
        "DOCUMENT_UPLOADED",
      ]);

      await client.query(
        "INSERT INTO core.idempotency_keys (id, scope, request_id, idempotency_key, response_fingerprint) VALUES ($1, $2, $3, $4, $5)",
        [randomUUID(), scope, requestId, idempotencyKey, documentId],
      );

      await client.query(
        "INSERT INTO core.audit_events (id, request_id, document_id, trace_id, event_type, event_body) VALUES ($1, $2, $3, $4, $5, $6)",
        [
          randomUUID(),
          requestId,
          documentId,
          traceId,
          "DOCUMENT_UPLOADED",
          { actor, request_id: requestId, document_id: documentId },
        ],
      );

      await client.query("COMMIT");

      // Publish event after commit.
      const payload: DocumentUploadedEvent = {
        event_name: EVENT_DOCUMENT_UPLOADED,
        request_id: requestId,
        document_id: documentId,
        idempotency_key: idempotencyKey,
        trace_id: traceId,
        occurred_at: new Date().toISOString(),
      };

      // Use a deterministic jobId to avoid duplicates across retries and to keep
      // job identity stable even if Redis is restarted (e.g., in local/test setups).
      const job = await this.queueContainer.queue.add(JOB_DOCUMENT_UPLOADED, payload, {
        jobId: `${documentId}__events`,
        removeOnComplete: 1000,
        removeOnFail: 1000,
        attempts: 3,
        backoff: { type: "exponential", delay: 1000 },
      });

      // Best-effort job record (no PHI).
      await pool.query(
        `INSERT INTO core.jobs
           (id, bullmq_job_id, queue, name, request_id, document_id, trace_id, status)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [
          randomUUID(),
          String(job.id),
          "pa.events",
          JOB_DOCUMENT_UPLOADED,
          requestId,
          documentId,
          traceId,
          "ENQUEUED",
        ],
      );

      return { request_id: requestId, document_id: documentId, trace_id: traceId, job_id: String(job.id) };
    } catch (e) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw e;
    } finally {
      client.release();
    }
  }

  async getRequest(requestId: string) {
    const res = await this.pgContainer.pool.query(
      `SELECT
          r.id,
          r.status,
          r.created_at,
          r.updated_at,
          p.document_id as pack_document_id,
          p.trace_id as pack_trace_id,
          p.decision as pack_decision,
          p.missing_fields as pack_missing_fields,
          p.explanation as pack_explanation,
          p.metadata as pack_metadata,
          p.created_at as pack_created_at,
          e.evidence as extracted_evidence,
          e.citations as extracted_citations
        FROM core.pa_requests r
        LEFT JOIN LATERAL (
          SELECT *
          FROM phi.evidence_packs ep
          WHERE ep.request_id = r.id
          ORDER BY ep.created_at DESC
          LIMIT 1
        ) p ON TRUE
        LEFT JOIN phi.extracted_evidence e
          ON e.document_id = p.document_id
        WHERE r.id = $1`,
      [requestId],
    );
    if (!res.rowCount) throw new NotFoundException("PA request not found");

    const row = res.rows[0];
    const evidence_pack =
      row.pack_document_id == null
        ? null
        : {
            document_id: row.pack_document_id,
            trace_id: row.pack_trace_id,
            decision: row.pack_decision,
            missing_fields: row.pack_missing_fields ?? [],
            explanation: row.pack_explanation,
            metadata: row.pack_metadata,
            created_at: row.pack_created_at,
            extracted_evidence: row.extracted_evidence ?? null,
            source_citations: row.extracted_citations ?? null,
          };

    return {
      id: row.id,
      status: row.status,
      created_at: row.created_at,
      updated_at: row.updated_at,
      evidence_pack,
    };
  }
}


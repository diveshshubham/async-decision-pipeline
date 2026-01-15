import { Inject, Injectable } from "@nestjs/common";
import type { Pool } from "pg";
import { PG_POOL } from "../db/db.module";

@Injectable()
export class AuditService {
  constructor(@Inject(PG_POOL) private readonly pgContainer: { pool: Pool }) {}

  async listByRequestId(requestId: string) {
    const res = await this.pgContainer.pool.query(
      `SELECT id, request_id, document_id, trace_id, event_type, event_body, created_at
         FROM core.audit_events
        WHERE request_id = $1
        ORDER BY created_at ASC`,
      [requestId],
    );
    return { request_id: requestId, events: res.rows };
  }
}


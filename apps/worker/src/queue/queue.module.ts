import { Module, OnModuleDestroy, OnModuleInit, Logger } from "@nestjs/common";
import { Queue, Worker } from "bullmq";
import IORedis from "ioredis";
import {
  QUEUE_PA_EVENTS,
  QUEUE_PA_EXTRACT,
  QUEUE_PA_OCR,
  QUEUE_PA_PACK,
  QUEUE_PA_POLICY,
} from "./queue.constants";
import { DbModule, PG_POOL } from "../db/db.module";
import type { Pool } from "pg";
import { randomUUID } from "crypto";
import { attachJobLifecycleHooks } from "./lifecycle";
import { workerConcurrency } from "./queue.utils";
import { createEventsWorker } from "./workers/events.worker";
import { createOcrWorker } from "./workers/ocr.worker";
import { createExtractWorker } from "./workers/extract.worker";
import { createPolicyWorker } from "./workers/policy.worker";
import { createPackWorker } from "./workers/pack.worker";

class EventsWorkerContainer implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(EventsWorkerContainer.name);
  private eventWorker?: Worker;
  private ocrWorker?: Worker;
  private extractWorker?: Worker;
  private policyWorker?: Worker;
  private packWorker?: Worker;

  private qOcr: Queue;
  private qExtract: Queue;
  private qPolicy: Queue;
  private qPack: Queue;

  constructor(private readonly connection: IORedis, private readonly pgContainer: { pool: Pool }) {
    this.qOcr = new Queue(QUEUE_PA_OCR, { connection });
    this.qExtract = new Queue(QUEUE_PA_EXTRACT, { connection });
    this.qPolicy = new Queue(QUEUE_PA_POLICY, { connection });
    this.qPack = new Queue(QUEUE_PA_PACK, { connection });
  }

  onModuleInit() {
    const pool = this.pgContainer.pool;

    const auditDlq = async (params: {
      request_id?: string;
      document_id?: string;
      trace_id?: string;
      stage: string;
      job_id: string | number | undefined;
      error: unknown;
    }) => {
      const msg = params.error instanceof Error ? params.error.message : String(params.error);
      const body = {
        stage: params.stage,
        job_id: params.job_id ? String(params.job_id) : null,
        error_message: msg.slice(0, 500),
      };

      if (params.request_id && params.trace_id) {
        await pool.query(
          "INSERT INTO core.audit_events (id, request_id, document_id, trace_id, event_type, event_body) VALUES ($1,$2,$3,$4,$5,$6)",
          [
            randomUUID(),
            params.request_id,
            params.document_id ?? null,
            params.trace_id,
            "JOB_DLQ",
            body,
          ],
        );
      }
    };

    const concurrency = workerConcurrency();

    this.eventWorker = createEventsWorker({
      connection: this.connection,
      pool,
      logger: this.logger,
      qOcr: this.qOcr,
      concurrency,
    });

    this.ocrWorker = createOcrWorker({
      connection: this.connection,
      pool,
      logger: this.logger,
      qExtract: this.qExtract,
      concurrency,
    });

    this.extractWorker = createExtractWorker({
      connection: this.connection,
      pool,
      logger: this.logger,
      qPolicy: this.qPolicy,
      concurrency,
    });

    this.policyWorker = createPolicyWorker({
      connection: this.connection,
      pool,
      logger: this.logger,
      qPack: this.qPack,
      concurrency,
    });

    this.packWorker = createPackWorker({
      connection: this.connection,
      pool,
      logger: this.logger,
      concurrency,
    });

    // Job lifecycle hooks:
    // - Mark job COMPLETED on success
    // - Mark job RETRYING on intermediate failures
    // - Mark job DLQ on final failure, and mirror DLQ into audit_events
    for (const [stage, queueName, w] of [
      ["events", QUEUE_PA_EVENTS, this.eventWorker],
      ["ocr", QUEUE_PA_OCR, this.ocrWorker],
      ["extract", QUEUE_PA_EXTRACT, this.extractWorker],
      ["policy", QUEUE_PA_POLICY, this.policyWorker],
      ["pack", QUEUE_PA_PACK, this.packWorker],
    ] as const) {
      attachJobLifecycleHooks({ pool, stage, queueName, worker: w, auditDlq });
    }
  }

  async onModuleDestroy() {
    await this.eventWorker?.close();
    await this.ocrWorker?.close();
    await this.extractWorker?.close();
    await this.policyWorker?.close();
    await this.packWorker?.close();
    await this.qOcr.close();
    await this.qExtract.close();
    await this.qPolicy.close();
    await this.qPack.close();
    await this.connection.quit();
  }
}

@Module({
  imports: [DbModule],
  providers: [
    {
      provide: EventsWorkerContainer,
      useFactory: (pgContainer: { pool: Pool }) => {
        const host = process.env.REDIS_HOST ?? "localhost";
        const port = Number(process.env.REDIS_PORT ?? 6379);
        const connection = new IORedis({ host, port, maxRetriesPerRequest: null });
        return new EventsWorkerContainer(connection, pgContainer);
      },
      inject: [PG_POOL],
    },
  ],
})
export class QueueModule {}


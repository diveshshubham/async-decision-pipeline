import { Module, OnModuleDestroy } from "@nestjs/common";
import { Queue } from "bullmq";
import IORedis from "ioredis";
import { QUEUE_PA_EVENTS } from "./queue.constants";

export const PA_EVENTS_QUEUE = Symbol("PA_EVENTS_QUEUE");

class QueueContainer implements OnModuleDestroy {
  constructor(
    public readonly queue: Queue,
    private readonly connection: IORedis,
  ) {}

  async onModuleDestroy() {
    await this.queue.close();
    await this.connection.quit();
  }
}

@Module({
  providers: [
    {
      provide: PA_EVENTS_QUEUE,
      useFactory: () => {
        const host = process.env.REDIS_HOST ?? "localhost";
        const port = Number(process.env.REDIS_PORT ?? 6379);
        const connection = new IORedis({ host, port, maxRetriesPerRequest: null });
        const queue = new Queue(QUEUE_PA_EVENTS, { connection });
        return new QueueContainer(queue, connection);
      },
    },
  ],
  exports: [PA_EVENTS_QUEUE],
})
export class QueueModule {}


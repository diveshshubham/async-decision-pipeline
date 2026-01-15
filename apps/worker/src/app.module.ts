import { Module } from "@nestjs/common";
import { HealthController } from "./health/health.controller";
import { MigrationService } from "./db/migration.service";
import { QueueModule } from "./queue/queue.module";
import { DbModule } from "./db/db.module";

@Module({
  controllers: [HealthController],
  providers: [MigrationService],
  imports: [DbModule, QueueModule],
})
export class AppModule {}


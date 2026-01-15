import { Module } from "@nestjs/common";
import { PaController } from "./pa.controller";
import { PaService } from "./pa.service";
import { DbModule } from "../db/db.module";
import { QueueModule } from "../queue/queue.module";

@Module({
  imports: [DbModule, QueueModule],
  controllers: [PaController],
  providers: [PaService],
})
export class PaModule {}


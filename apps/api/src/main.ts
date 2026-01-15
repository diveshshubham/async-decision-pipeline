import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import { Logger, RequestMethod } from "@nestjs/common";
import { AppModule } from "./app.module";
import { MigrationService } from "./db/migration.service";

async function bootstrap() {
  const app = await NestFactory.create(AppModule, {
    logger: ["log", "error", "warn"],
  });

  app.enableShutdownHooks();

  // Ensure DB schemas/tables exist before serving traffic.
  await app.get(MigrationService).runMigrations();

  // Keep health outside versioned API prefix.
  app.setGlobalPrefix("v1", {
    exclude: [{ path: "health", method: RequestMethod.GET }],
  });

  const port = Number(process.env.PORT ?? 5000);
  await app.listen(port);

  Logger.log(`API listening on :${port}`, "bootstrap");
}

void bootstrap();


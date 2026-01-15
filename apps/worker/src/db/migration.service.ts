import { Injectable, Logger } from "@nestjs/common";
import { Pool } from "pg";
import * as path from "path";
import { readdir, readFile } from "fs/promises";

@Injectable()
export class MigrationService {
  private readonly logger = new Logger(MigrationService.name);

  async runMigrations(): Promise<void> {
    const databaseUrl = process.env.DATABASE_URL;
    if (!databaseUrl) {
      throw new Error("DATABASE_URL is required");
    }

    const pool = new Pool({ connectionString: databaseUrl });

    try {
      const client = await pool.connect();
      try {
        // Prevent concurrent migrators (api + worker) from racing.
        await client.query("SELECT pg_advisory_lock($1)", [941337001]);

        await client.query(`
          CREATE SCHEMA IF NOT EXISTS core;
          CREATE TABLE IF NOT EXISTS core.schema_migrations (
            id TEXT PRIMARY KEY,
            applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
          );
        `);

        const migrationsDir = path.resolve(process.cwd(), "db", "migrations");
        const files = (await readdir(migrationsDir))
          .filter((f) => f.endsWith(".sql"))
          .sort();

        for (const file of files) {
          const id = file;
          const already = await client.query(
            "SELECT 1 FROM core.schema_migrations WHERE id = $1",
            [id],
          );
          if (already.rowCount) continue;

          this.logger.log({ msg: "applying_migration", id });
          const sql = await readFile(path.join(migrationsDir, file), "utf8");
          await client.query("BEGIN");
          try {
            await client.query(sql);
            await client.query("INSERT INTO core.schema_migrations (id) VALUES ($1)", [id]);
            await client.query("COMMIT");
          } catch (err) {
            await client.query("ROLLBACK");
            throw err;
          }
        }
      } finally {
        await client.query("SELECT pg_advisory_unlock($1)", [941337001]).catch(() => undefined);
        client.release();
      }
    } finally {
      await pool.end();
    }
  }
}


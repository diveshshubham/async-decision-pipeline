import { Module, OnModuleDestroy } from "@nestjs/common";
import { Pool } from "pg";

export const PG_POOL = Symbol("PG_POOL");

class PoolContainer implements OnModuleDestroy {
  constructor(public readonly pool: Pool) {}
  async onModuleDestroy() {
    await this.pool.end();
  }
}

@Module({
  providers: [
    {
      provide: PG_POOL,
      useFactory: () => {
        const databaseUrl = process.env.DATABASE_URL;
        if (!databaseUrl) throw new Error("DATABASE_URL is required");
        return new PoolContainer(new Pool({ connectionString: databaseUrl }));
      },
    },
  ],
  exports: [PG_POOL],
})
export class DbModule {}


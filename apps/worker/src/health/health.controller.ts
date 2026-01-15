import { Controller, Get } from "@nestjs/common";
import { getMetricsSnapshot } from "../metrics/metrics";

@Controller("health")
export class HealthController {
  @Get()
  health() {
    return { status: "ok", metrics: getMetricsSnapshot() };
  }
}


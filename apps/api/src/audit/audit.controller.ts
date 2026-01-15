import { BadRequestException, Controller, Get, Query } from "@nestjs/common";
import { AuditService } from "./audit.service";

@Controller("audit")
export class AuditController {
  constructor(private readonly audit: AuditService) {}

  @Get()
  async list(@Query("request_id") requestId: string | undefined) {
    if (!requestId) throw new BadRequestException("request_id is required");
    return await this.audit.listByRequestId(requestId);
  }
}


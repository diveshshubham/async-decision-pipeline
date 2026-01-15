import { Body, Controller, Get, Headers, Param, Post } from "@nestjs/common";
import { PaService } from "./pa.service";

@Controller("pa-requests")
export class PaController {
  constructor(private readonly pa: PaService) {}

  @Post()
  async createRequest(@Headers("x-api-key") apiKey: string | undefined) {
    return await this.pa.createRequest({ actor: apiKey ?? "anonymous" });
  }

  @Post(":id/documents")
  async uploadDocument(
    @Param("id") requestId: string,
    @Headers("idempotency-key") idempotencyKey: string | undefined,
    @Headers("x-api-key") apiKey: string | undefined,
    @Body() body: { text?: string },
  ) {
    return await this.pa.uploadDocument({
      requestId,
      idempotencyKey,
      actor: apiKey ?? "anonymous",
      text: body?.text,
    });
  }

  @Get(":id")
  async getRequest(@Param("id") requestId: string) {
    return await this.pa.getRequest(requestId);
  }
}


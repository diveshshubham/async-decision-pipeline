import { UnrecoverableError } from "bullmq";

export class RetryableStageError extends Error {
  public readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

export class NonRetryableStageError extends UnrecoverableError {
  public readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}


import type { GrammarFailure, GrammarFailureReason, GrammarRun } from "../../lib/grammar/model";

export type GrammarErrorDetails = Pick<GrammarFailure, "reason" | "providerRequestId" | "httpStatus">;
export class GrammarEngineError extends Error {
  readonly details: GrammarErrorDetails;
  constructor(readonly code: NonNullable<GrammarRun["error"]>, details?: Partial<GrammarErrorDetails>) {
    super(code);
    const defaults: Record<NonNullable<GrammarRun["error"]>, GrammarFailureReason> = {
      unavailable: "configuration", failed: "unknown", interrupted: "interrupted", documents: "documentSearch", tooLarge: "inputTooLarge",
    };
    this.details = { reason: details?.reason ?? defaults[code],
      ...(details?.providerRequestId && /^[a-zA-Z0-9_-]{1,160}$/u.test(details.providerRequestId) ? { providerRequestId: details.providerRequestId } : {}),
      ...(details?.httpStatus && Number.isInteger(details.httpStatus) && details.httpStatus >= 100 && details.httpStatus <= 599 ? { httpStatus: details.httpStatus } : {}),
    };
  }
}

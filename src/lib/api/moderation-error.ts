import { NextResponse } from "next/server";
import { apiError, type ApiErrorCode } from "@/lib/api/errors";
import { ModerationError } from "@/lib/moderation";

/** Map a ModerationError's domain code to the v1 API error envelope. */
const CODE_MAP: Record<ModerationError["code"], ApiErrorCode> = {
  NOT_FOUND: "NOT_FOUND",
  INVALID: "INVALID_INPUT",
  FORBIDDEN: "FORBIDDEN",
  ALREADY_REPORTED: "CONFLICT",
};

export function mapModerationError(e: unknown): NextResponse {
  if (e instanceof ModerationError) {
    return apiError(CODE_MAP[e.code], e.message);
  }
  console.error("[moderation api] unexpected error", e);
  return apiError("INTERNAL", "Something went wrong. Please try again.");
}

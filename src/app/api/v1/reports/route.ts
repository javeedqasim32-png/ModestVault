import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { apiError } from "@/lib/api/errors";
import { requireBearer } from "@/lib/api/bearer-auth";
import { parseJsonBody } from "@/lib/api/validate";
import { mapModerationError } from "@/lib/api/moderation-error";
import {
    REPORT_DETAILS_MAX,
    REPORT_REASONS,
    REPORT_TARGET_TYPES,
    reportContent,
} from "@/lib/moderation";

export const dynamic = "force-dynamic";

const ReportBody = z.object({
    targetType: z.enum(REPORT_TARGET_TYPES),
    targetId: z.string().uuid(),
    reason: z.enum(REPORT_REASONS),
    details: z.string().max(REPORT_DETAILS_MAX).nullable().optional(),
});

/**
 * POST /api/v1/reports — report a user, listing, message or conversation.
 * Comments use /api/v1/comments/[id]/report. One report per (user, target);
 * admins are notified on each.
 */
export async function POST(req: NextRequest) {
    const principal = await requireBearer(req);
    if (!principal) return apiError("UNAUTHORIZED", "Sign in required.");

    const parsed = await parseJsonBody(req, ReportBody);
    if (parsed instanceof NextResponse) return parsed;

    try {
        return NextResponse.json(
            await reportContent({
                reporterId: principal.id,
                targetType: parsed.targetType,
                targetId: parsed.targetId,
                reason: parsed.reason,
                details: parsed.details ?? null,
            }),
        );
    } catch (e) {
        return mapModerationError(e);
    }
}

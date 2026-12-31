import { NextRequest, NextResponse } from "next/server";
import { apiError } from "@/lib/api/errors";
import { requireBearer } from "@/lib/api/bearer-auth";
import { mapModerationError } from "@/lib/api/moderation-error";
import { blockUser, unblockUser } from "@/lib/moderation";

export const dynamic = "force-dynamic";

const uuidRegex =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** POST /api/v1/users/[id]/block — idempotent. Admins can't be blocked. */
export async function POST(
    req: NextRequest,
    { params }: { params: Promise<{ id: string }> },
) {
    const principal = await requireBearer(req);
    if (!principal) return apiError("UNAUTHORIZED", "Sign in required.");
    const { id } = await params;
    if (!uuidRegex.test(id)) return apiError("NOT_FOUND", "User not found.");

    try {
        return NextResponse.json(
            await blockUser({ blockerId: principal.id, blockedId: id }),
        );
    } catch (e) {
        return mapModerationError(e);
    }
}

/** DELETE /api/v1/users/[id]/block — idempotent unblock. */
export async function DELETE(
    req: NextRequest,
    { params }: { params: Promise<{ id: string }> },
) {
    const principal = await requireBearer(req);
    if (!principal) return apiError("UNAUTHORIZED", "Sign in required.");
    const { id } = await params;
    if (!uuidRegex.test(id)) return apiError("NOT_FOUND", "User not found.");

    try {
        return NextResponse.json(
            await unblockUser({ blockerId: principal.id, blockedId: id }),
        );
    } catch (e) {
        return mapModerationError(e);
    }
}

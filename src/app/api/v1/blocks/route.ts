import { NextRequest, NextResponse } from "next/server";
import { apiError } from "@/lib/api/errors";
import { requireBearer } from "@/lib/api/bearer-auth";
import { listBlockedUsers } from "@/lib/moderation";

export const dynamic = "force-dynamic";

/** GET /api/v1/blocks — users the caller has blocked, newest first. */
export async function GET(req: NextRequest) {
    const principal = await requireBearer(req);
    if (!principal) return apiError("UNAUTHORIZED", "Sign in required.");
    return NextResponse.json({ users: await listBlockedUsers(principal.id) });
}

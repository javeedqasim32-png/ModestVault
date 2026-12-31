import { prisma } from "@/lib/prisma";
import { createNotification } from "@/app/actions/notifications";

/**
 * User blocking + content reports (App Store guideline 1.2: apps with
 * user-generated content must let people report content and block abusive
 * users). ALL rules live here; the mobile API (/api/v1/users/[id]/block,
 * /api/v1/blocks, /api/v1/reports) and the web server actions are thin
 * wrappers, and messaging / offers / comments / feeds call the read helpers.
 *
 * Semantics:
 *   - A block stops CONTACT in both directions: neither side can start a
 *     conversation, send a message or make an offer to the other.
 *   - The blocker also stops SEEING the blocked user: their listings drop out
 *     of feeds, their comments are hidden, and the conversation leaves the
 *     blocker's inbox. The blocked user is not told.
 *   - Admins can't be blocked, so the support thread always stays reachable.
 *   - Reports notify every admin; one report per (reporter, target).
 */

export class ModerationError extends Error {
  constructor(
    public code: "NOT_FOUND" | "INVALID" | "FORBIDDEN" | "ALREADY_REPORTED",
    message: string,
  ) {
    super(message);
    this.name = "ModerationError";
  }
}

export const REPORT_TARGET_TYPES = ["USER", "LISTING", "MESSAGE", "CONVERSATION"] as const;
export type ReportTargetType = (typeof REPORT_TARGET_TYPES)[number];

export const REPORT_REASONS = ["SPAM", "SCAM", "HARASSMENT", "INAPPROPRIATE", "COUNTERFEIT", "OTHER"] as const;
export type ReportReason = (typeof REPORT_REASONS)[number];

const REASON_LABELS: Record<ReportReason, string> = {
  SPAM: "Spam",
  SCAM: "Scam or fraud",
  HARASSMENT: "Harassment or hate",
  INAPPROPRIATE: "Inappropriate content",
  COUNTERFEIT: "Counterfeit or prohibited item",
  OTHER: "Other",
};

export const REPORT_DETAILS_MAX = 500;

// ---------------------------------------------------------------------------
// Blocking
// ---------------------------------------------------------------------------

export async function blockUser(input: { blockerId: string; blockedId: string }) {
  if (input.blockerId === input.blockedId) {
    throw new ModerationError("INVALID", "You can't block yourself.");
  }
  const target = await prisma.user.findUnique({
    where: { id: input.blockedId },
    select: { id: true, is_admin: true },
  });
  if (!target) throw new ModerationError("NOT_FOUND", "User not found.");
  if (target.is_admin) {
    throw new ModerationError("FORBIDDEN", "Modaire support can't be blocked.");
  }

  await prisma.userBlock.upsert({
    where: { blocker_id_blocked_id: { blocker_id: input.blockerId, blocked_id: input.blockedId } },
    create: { blocker_id: input.blockerId, blocked_id: input.blockedId },
    update: {},
  });
  // A block also ends any follow relationship, both ways.
  await prisma.follow.deleteMany({
    where: {
      OR: [
        { follower_id: input.blockerId, following_id: input.blockedId },
        { follower_id: input.blockedId, following_id: input.blockerId },
      ],
    },
  });
  return { blocked: true };
}

export async function unblockUser(input: { blockerId: string; blockedId: string }) {
  await prisma.userBlock.deleteMany({
    where: { blocker_id: input.blockerId, blocked_id: input.blockedId },
  });
  return { blocked: false };
}

export async function listBlockedUsers(blockerId: string) {
  const rows = await prisma.userBlock.findMany({
    where: { blocker_id: blockerId },
    orderBy: { created_at: "desc" },
    select: {
      created_at: true,
      blocked: { select: { id: true, first_name: true, last_name: true, profile_image: true } },
    },
  });
  return rows.map((r) => ({
    id: r.blocked.id,
    firstName: r.blocked.first_name,
    lastName: r.blocked.last_name,
    profileImage: r.blocked.profile_image,
    blockedAt: r.created_at.toISOString(),
  }));
}

/** Ids of users the viewer has blocked (what the viewer should stop seeing). */
export async function getBlockedIds(viewerId: string | null | undefined): Promise<string[]> {
  if (!viewerId) return [];
  const rows = await prisma.userBlock.findMany({
    where: { blocker_id: viewerId },
    select: { blocked_id: true },
  });
  return rows.map((r) => r.blocked_id);
}

/** Block state between two users, from `viewerId`'s point of view. */
export async function getBlockState(viewerId: string, otherId: string) {
  if (viewerId === otherId) return { blockedByMe: false, blockedMe: false };
  const rows = await prisma.userBlock.findMany({
    where: {
      OR: [
        { blocker_id: viewerId, blocked_id: otherId },
        { blocker_id: otherId, blocked_id: viewerId },
      ],
    },
    select: { blocker_id: true },
  });
  return {
    blockedByMe: rows.some((r) => r.blocker_id === viewerId),
    blockedMe: rows.some((r) => r.blocker_id === otherId),
  };
}

/** True when either user has blocked the other (contact is not allowed). */
export async function isBlockedEitherWay(a: string, b: string): Promise<boolean> {
  if (a === b) return false;
  const n = await prisma.userBlock.count({
    where: {
      OR: [
        { blocker_id: a, blocked_id: b },
        { blocker_id: b, blocked_id: a },
      ],
    },
  });
  return n > 0;
}

/** Same user-facing wording everywhere contact is refused. */
export const BLOCKED_CONTACT_MESSAGE = "You can't contact this user.";

// ---------------------------------------------------------------------------
// Reports
// ---------------------------------------------------------------------------

export async function reportContent(input: {
  reporterId: string;
  targetType: ReportTargetType;
  targetId: string;
  reason: ReportReason;
  details?: string | null;
}) {
  const reportedUserId = await resolveReportedUser(input.reporterId, input.targetType, input.targetId);
  if (reportedUserId === input.reporterId) {
    throw new ModerationError("INVALID", "You can't report your own content.");
  }
  const details = input.details?.trim().slice(0, REPORT_DETAILS_MAX) || null;

  try {
    await prisma.contentReport.create({
      data: {
        reporter_id: input.reporterId,
        target_type: input.targetType,
        target_id: input.targetId,
        reported_user_id: reportedUserId,
        reason: input.reason,
        details,
      },
    });
  } catch (e: unknown) {
    if ((e as { code?: string })?.code === "P2002") {
      throw new ModerationError("ALREADY_REPORTED", "You've already reported this. Our team will review it.");
    }
    throw e;
  }

  const what = input.targetType.toLowerCase();
  await notifyAdmins(
    "CONTENT_REPORTED",
    `Report: ${what}`,
    `A ${what} was reported for "${REASON_LABELS[input.reason]}"${details ? `: "${details.slice(0, 80)}"` : "."}`,
    adminLinkFor(input.targetType, input.targetId, reportedUserId),
  );
  return { reported: true };
}

/**
 * Check the target exists and the reporter is allowed to see it, and return
 * the account responsible for it. Messages and conversations can only be
 * reported by a participant (don't leak existence to anyone else).
 */
async function resolveReportedUser(
  reporterId: string,
  type: ReportTargetType,
  id: string,
): Promise<string | null> {
  switch (type) {
    case "USER": {
      const u = await prisma.user.findUnique({ where: { id }, select: { id: true } });
      if (!u) throw new ModerationError("NOT_FOUND", "User not found.");
      return u.id;
    }
    case "LISTING": {
      const l = await prisma.listing.findUnique({ where: { id }, select: { user_id: true } });
      if (!l) throw new ModerationError("NOT_FOUND", "Listing not found.");
      return l.user_id;
    }
    case "MESSAGE": {
      const m = await prisma.conversationMessage.findUnique({
        where: { id },
        select: { sender_id: true, conversation: { select: { buyer_id: true, seller_id: true } } },
      });
      if (!m || (m.conversation.buyer_id !== reporterId && m.conversation.seller_id !== reporterId)) {
        throw new ModerationError("NOT_FOUND", "Message not found.");
      }
      return m.sender_id;
    }
    case "CONVERSATION": {
      const c = await prisma.conversation.findUnique({
        where: { id },
        select: { buyer_id: true, seller_id: true },
      });
      if (!c || (c.buyer_id !== reporterId && c.seller_id !== reporterId)) {
        throw new ModerationError("NOT_FOUND", "Conversation not found.");
      }
      return c.buyer_id === reporterId ? c.seller_id : c.buyer_id;
    }
  }
}

function adminLinkFor(type: ReportTargetType, id: string, reportedUserId: string | null): string {
  switch (type) {
    case "LISTING":
      return `/listings/${id}`;
    case "USER":
      return `/sellers/${id}`;
    default:
      return reportedUserId ? `/sellers/${reportedUserId}` : "/admin/listings";
  }
}

async function notifyAdmins(type: string, title: string, body: string, linkUrl: string) {
  const admins = await prisma.user.findMany({
    where: { is_admin: true, is_disabled: false },
    select: { id: true },
  });
  await Promise.all(
    admins.map(async (a) => {
      try {
        await createNotification({ userId: a.id, type, title, body, linkUrl });
      } catch (e) {
        console.warn("[moderation] admin notify failed (non-fatal)", { type, e });
      }
    }),
  );
}

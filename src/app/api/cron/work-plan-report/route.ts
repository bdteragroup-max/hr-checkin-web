import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const CRON_SECRET = process.env.CRON_SECRET || "hr-checkin-secret-123";

/**
 * Disabled: Daily work plan pre-checkin hourly notifications are retired
 * now that regular attendance operates via HumanSoft.
 */
export async function GET(req: Request) {
    const { searchParams } = new URL(req.url);
    const secret = searchParams.get("secret");

    if (secret !== CRON_SECRET) {
        return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
    }

    return NextResponse.json({
        ok: true,
        skipped: true,
        reason: "DISABLED_MOVED_TO_HUMANSOFT",
        message: "Work-plan hourly cron is disabled because attendance moved to HumanSoft.",
    });
}

import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { verifyToken } from "@/lib/jwt";
import {
    isAutomatedBotUserAgent,
    issueCheckinChallenge,
} from "@/lib/botGuard";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
    const ua = req.headers.get("user-agent");
    const botCheck = isAutomatedBotUserAgent(ua, true);
    if (botCheck.isBot) {
        return NextResponse.json({ error: "BOT_DETECTED" }, { status: 403 });
    }

    const token = (await cookies()).get("token")?.value;
    if (!token) {
        return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
    }

    try {
        const payload = verifyToken(token);
        if (!payload?.emp_id) {
            return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
        }

        const challenge = issueCheckinChallenge(payload.emp_id, ua);
        return NextResponse.json(
            { ok: true, nonce: challenge.nonce, expiresAt: challenge.expiresAt },
            { headers: { "Cache-Control": "no-store, max-age=0" } }
        );
    } catch {
        return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
    }
}

import { NextResponse } from "next/server";
import { verifyToken } from "@/lib/jwt";
import { requireAdmin } from "@/lib/adminAuth";
import { cookies } from "next/headers";
import { calculateAttendanceStats } from "@/lib/attendanceCalculator";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
    const cookieStore = await cookies();
    const token = cookieStore.get("token")?.value;

    let authorized = false;
    if (token) {
        try {
            verifyToken(token);
            authorized = true;
        } catch {
            authorized = false;
        }
    }

    if (!authorized) {
        try {
            await requireAdmin();
            authorized = true;
        } catch {
            return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
        }
    }

    try {
        const { searchParams } = new URL(req.url);
        const emp_id = searchParams.get("emp_id");
        const startStr = searchParams.get("start");
        const endStr = searchParams.get("end");
        const forceRefresh = searchParams.get("refresh") === "1";

        if (!emp_id || !startStr || !endStr || startStr === "null" || endStr === "null" || startStr === "undefined" || endStr === "undefined") {
            return NextResponse.json({ error: "MISSING_PARAMS" }, { status: 400 });
        }

        const stats = await calculateAttendanceStats(
            emp_id,
            startStr,
            endStr,
            { forceRefresh }
        );

        return NextResponse.json({ ok: true, stats });
    } catch (e: any) {
        console.error("[API/TEAM/KPI/ATTENDANCE] Error:", e);
        return NextResponse.json({ error: "INTERNAL_ERROR" }, { status: 500 });
    }
}

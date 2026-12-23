import { NextResponse } from "next/server";
import { requireAdmin, requireAdminOrSupervisor } from "@/lib/adminAuth";
import { cookies } from "next/headers";
import { computeGoldAttributionForEmployees } from "@/lib/goldCoinAttribution";

async function authenticateAdmin() {
    const cookieStore = await cookies();
    const adminToken = cookieStore.get("admin_token")?.value;
    const userToken = cookieStore.get("token")?.value;

    if (adminToken) {
        try {
            const admin = await requireAdmin();
            return { ok: true as const, username: admin.emp_id, role: admin.role };
        } catch {}
    }

    if (userToken) {
        try {
            const auth = await requireAdminOrSupervisor();
            return { ok: true as const, username: auth.username, role: auth.role };
        } catch {}
    }

    return { ok: false as const, error: NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 }) };
}

export async function GET(request: Request) {
    const auth = await authenticateAdmin();
    if (!auth.ok) return auth.error;

    const { searchParams } = new URL(request.url);
    const empId = (searchParams.get("emp_id") || "").trim();

    if (!empId) {
        return NextResponse.json({ success: false, error: "MISSING_EMP_ID" }, { status: 400 });
    }

    try {
        const map = await computeGoldAttributionForEmployees([empId]);
        const history = map.get(empId) || null;
        return NextResponse.json({ success: true, history });
    } catch (error: any) {
        console.error("[API/ADMIN/REDEMPTIONS/GOLD-HISTORY] Error:", error);
        return NextResponse.json({ success: false, error: "Failed to load Gold coin history" }, { status: 500 });
    }
}

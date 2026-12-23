import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAdmin, requireAdminOrSupervisor } from "@/lib/adminAuth";
import { cookies } from "next/headers";
import { computeGoldAttributionForEmployees } from "@/lib/goldCoinAttribution";

function hasGoldCost(r: any): boolean {
    if (Array.isArray(r.costs) && r.costs.length > 0) {
        return r.costs.some((c: any) => String(c?.coin_type || "").toUpperCase() === "GOLD" && Number(c?.amount) > 0);
    }
    if (Array.isArray(r.reward?.costs) && r.reward.costs.length > 0) {
        return r.reward.costs.some((c: any) => String(c?.coin_type || "").toUpperCase() === "GOLD" && Number(c?.amount) > 0);
    }
    return String(r.coin_type_id || r.reward?.required_coin_type || "").toUpperCase() === "GOLD";
}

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
    const statusQuery = searchParams.get("status") || "pending"; // 'pending' or 'history'

    try {
        let whereClause: any = {};
        let orderByClause: any = {};

        if (statusQuery === "pending") {
            whereClause.status = "pending";
            orderByClause.redeemed_at = "asc"; // Oldest first
        } else {
            whereClause.status = { in: ["fulfilled", "rejected", "cancelled"] };
            orderByClause.redeemed_at = "desc"; // Newest first for history
        }

        const redemptions = await prisma.reward_redemptions.findMany({
            where: whereClause,
            orderBy: orderByClause,
            include: {
                employee: {
                    select: { name: true, nickname: true, emp_id: true }
                },
                reward: {
                    select: { name: true, required_coins: true, required_coin_type: true, costs: true }
                },
                processor: {
                    select: { name: true }
                }
            }
        });

        const goldEmpIds = Array.from(
            new Set(redemptions.filter(hasGoldCost).map((r) => r.emp_id))
        );
        const goldHistoryMap =
            goldEmpIds.length > 0
                ? await computeGoldAttributionForEmployees(goldEmpIds)
                : new Map();

        const enriched = redemptions.map((r) => {
            const empHistory = goldHistoryMap.get(r.emp_id);
            const goldAttribution = empHistory?.attributions_by_redemption?.[r.id] || null;
            const empName =
                r.employee?.nickname && !r.employee.name.includes(`(${r.employee.nickname})`)
                    ? `${r.employee.name} (${r.employee.nickname})`
                    : r.employee?.name || r.emp_id;
            return {
                ...r,
                employee: {
                    ...r.employee,
                    name: empName,
                },
                gold_attribution: goldAttribution,
            };
        });

        return NextResponse.json({ success: true, redemptions: enriched });
    } catch (error: any) {
        console.error("GET Admin Redemptions Error:", error);
        return NextResponse.json({ error: "Failed to fetch redemptions" }, { status: 500 });
    }
}

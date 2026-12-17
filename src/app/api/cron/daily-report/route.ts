import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getTodayBangkokISO, formatTime24h, formatDateThai } from "@/utils/time";
import { triggerSmartSync } from "@/lib/humansoft";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const LINE_CHANNEL_ACCESS_TOKEN = process.env.LINE_CHANNEL_ACCESS_TOKEN;
const CRON_SECRET = process.env.CRON_SECRET || "hr-checkin-secret-123";
const MANAGEMENT_LINE_USER_ID = process.env.MANAGEMENT_LINE_USER_ID;

function todayBangkok() {
    const iso = getTodayBangkokISO();
    const [y, m, d] = iso.split("-");
    const date = new Date(`${iso}T00:00:00Z`); // Explicit UTC for Prisma @db.Date
    return { dateStr: iso, date, iso };
}

async function sendFlexMessage(to: string, flex: any, altText: string) {
    if (!LINE_CHANNEL_ACCESS_TOKEN) {
        console.error("[DAILY REPORT] LINE_CHANNEL_ACCESS_TOKEN is MISSING.");
        return false;
    }
    try {
        const res = await fetch("https://api.line.me/v2/bot/message/push", {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${LINE_CHANNEL_ACCESS_TOKEN}`,
            },
            body: JSON.stringify({
                to,
                messages: [{ type: "flex", altText, contents: flex }],
            }),
        });
        if (!res.ok) {
            const err = await res.text();
            console.error(`[DAILY REPORT] LINE push error (${res.status}):`, err);
            return false;
        }
        console.log("[DAILY REPORT] Report sent successfully.");
        return true;
    } catch (e: any) {
        console.error("[DAILY REPORT] Exception:", e.message);
        return false;
    }
}

export async function GET(req: Request) {
    const { searchParams } = new URL(req.url);
    const secret = searchParams.get("secret");

    if (secret !== CRON_SECRET) {
        return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
    }

    const targetId = searchParams.get("targetId") || MANAGEMENT_LINE_USER_ID;
    if (!targetId) {
        return NextResponse.json({ error: "NO_TARGET_ID" }, { status: 400 });
    }

    try {
        await triggerSmartSync().catch(() => {});

        const { dateStr, date } = todayBangkok();
        const todayStart = date;
        const todayEnd = new Date(date);
        todayEnd.setHours(23, 59, 59, 999);

        // ── 1. Active Web Pending Approvals (Leave/OT moved to HumanSoft) ──
        const [pendingMissingCheckin, pendingTravel, pendingCommission, pendingKpi] = await Promise.all([
            prisma.missing_checkin_reports.count({ where: { status: { in: ["pending_supervisor", "pending_hr"] } } }),
            prisma.travel_claims.count({ where: { status: { in: ["pending_supervisor", "pending_admin", "pending_hr"] } } }),
            prisma.commission_claims.count({ where: { status: { in: ["pending_supervisor", "pending_admin", "pending_hr"] } } }),
            prisma.kpi_evaluations.count({ where: { status: { in: ["pending_supervisor", "PENDING_APPROVAL", "pending_approval"] } } }),
        ]);

        // ── 2. Today's Attendance ──
        const activeEmployees = await prisma.employees.findMany({
            where: { is_active: true },
            select: { emp_id: true, name: true },
        });

        const todayCheckins = await prisma.checkins.findMany({
            where: { date_key: todayStart },
            select: { emp_id: true, type: true, late_status: true },
        });

        // Approved leaves overlapping today
        const todayLeaves = await prisma.leave_requests.findMany({
            where: {
                status: "approved",
                start_date: { lte: todayStart },
                end_date: { gte: todayStart },
            },
            select: { emp_id: true },
        });

        // Approved travels overlapping today
        const todayTravels = await prisma.travel_claims.findMany({
            where: {
                status: "approved",
                date: { lte: todayStart },
                OR: [
                    { end_date: { gte: todayStart } },
                    { end_date: null, date: { gte: todayStart } }
                ]
            },
            select: { emp_id: true },
        });

        const onLeaveIds = new Set(todayLeaves.map(l => l.emp_id));
        const onTravelIds = new Set(todayTravels.map(t => t.emp_id));

        // Who checked in today
        const checkedInIds = new Set(todayCheckins.map(c => c.emp_id));

        // Who was late
        const lateIds = new Set(
            todayCheckins.filter(c => c.late_status === "late").map(c => c.emp_id)
        );

        const totalActive = activeEmployees.length;
        const onLeaveCount = onLeaveIds.size;
        const onTravelCount = onTravelIds.size;
        const checkedInCount = checkedInIds.size;
        const lateCount = lateIds.size;

        // Absent = active employees who didn't check in AND are not on leave AND are not on travel
        const absentCount = activeEmployees.filter(
            e => !checkedInIds.has(e.emp_id) && !onLeaveIds.has(e.emp_id) && !onTravelIds.has(e.emp_id)
        ).length;

        // ── Build Flex Message ──
        const dateLabel = formatDateThai(date);

        const flex = {
            type: "bubble",
            size: "mega",
            header: {
                type: "box",
                layout: "vertical",
                contents: [
                    { type: "text", text: "📊 รายงานประจำวัน", weight: "bold", size: "lg", color: "#1d4ed8" },
                    { type: "text", text: dateLabel, size: "sm", color: "#6b7280", margin: "sm" },
                ],
                backgroundColor: "#eff6ff",
                paddingAll: "16px",
            },
            body: {
                type: "box",
                layout: "vertical",
                spacing: "lg",
                paddingAll: "16px",
                contents: [
                    // ── Section 1: Pending Approvals ──
                    { type: "text", text: "สถานะคำขอ", weight: "bold", size: "md", color: "#111827" },
                    {
                        type: "box",
                        layout: "vertical",
                        spacing: "sm",
                        margin: "sm",
                        contents: [
                            makeRow("🕐 คำร้องขอเงินคืนรออนุมัติ", pendingMissingCheckin, pendingMissingCheckin > 0 ? "#ea580c" : "#6b7280"),
                            makeRow("🕐 เบี้ยเลี้ยง/ที่พักรออนุมัติ", pendingTravel, pendingTravel > 0 ? "#ea580c" : "#6b7280"),
                            makeRow("🕐 ค่าคอมมิชชั่นรออนุมัติ", pendingCommission, pendingCommission > 0 ? "#7c3aed" : "#6b7280"),
                            makeRow("🕐 ประเมิน KPI รอดำเนินการ", pendingKpi, pendingKpi > 0 ? "#2563eb" : "#6b7280"),
                        ],
                    },
                    { type: "separator", margin: "lg" },
                    // ── Section 2: Daily Overview ──
                    { type: "text", text: "ภาพรวมวันนี้", weight: "bold", size: "md", color: "#111827", margin: "lg" },
                    {
                        type: "box",
                        layout: "vertical",
                        spacing: "sm",
                        margin: "sm",
                        contents: [
                            makeRow("✅ เข้างาน", checkedInCount, "#16a34a", "คน"),
                            makeRow("⏰ สาย", lateCount, lateCount > 0 ? "#dc2626" : "#6b7280", "คน"),
                            makeRow("❌ ไม่มาลงเวลา", absentCount, absentCount > 0 ? "#dc2626" : "#6b7280", "คน"),
                            makeRow("📝 ลา", onLeaveCount, "#3b82f6", "คน"),
                            makeRow("🚗 ต่างจังหวัด", onTravelCount, "#0ea5e9", "คน"),
                            makeRow("👥 พนักงานทั้งหมด", totalActive, "#6b7280", "คน"),
                        ],
                    },
                ],
            },
        };

        await sendFlexMessage(targetId, flex, `รายงานประจำวัน ${dateLabel}`);

        return NextResponse.json({
            ok: true,
            report: {
                date: dateStr,
                pending: {
                    missingCheckin: pendingMissingCheckin,
                    travel: pendingTravel,
                    commission: pendingCommission,
                    kpi: pendingKpi,
                },
                attendance: { total: totalActive, checkedIn: checkedInCount, late: lateCount, absent: absentCount, onLeave: onLeaveCount },
            },
        });
    } catch (error: any) {
        console.error("[DAILY REPORT] Error:", error);
        return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
    }
}

function makeRow(label: string, value: number, color: string, unit: string = "รายการ") {
    return {
        type: "box",
        layout: "horizontal",
        contents: [
            { type: "text", text: label, size: "sm", color: "#6b7280", flex: 7 },
            { type: "text", text: `${value} ${unit}`, size: "sm", color, weight: "bold", flex: 3, align: "end" },
        ],
    };
}

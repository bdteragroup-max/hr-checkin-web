import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/adminAuth";
import { sendEmployeeLeaveStatusNotification, sendManagementLeaveSummary } from "@/utils/lineMessaging";

export const dynamic = "force-dynamic";

export const runtime = "nodejs";

function jsonSafe<T>(v: T): any {
    if (typeof v === "bigint") return v.toString();
    if (v instanceof Date) return v.toISOString();
    if (Array.isArray(v)) return v.map(jsonSafe);
    if (v && typeof v === "object") {
        const out: any = {};
        for (const [k, val] of Object.entries(v as any)) out[k] = jsonSafe(val);
        return out;
    }
    return v;
}

export async function POST(
    _req: Request,
    _ctx: { params: Promise<{ id: string }> }
) {
    return NextResponse.json(
        {
            ok: false,
            error: "READ_ONLY_HUMANSOFT",
            message: "หน้าจัดการการลาปรับเป็นโหมดดูประวัติจาก HumanSoft อย่างเดียวแล้ว กรุณาอนุมัติใบลาบนระบบ HumanSoft",
        },
        { status: 403 }
    );
}

async function _legacyAdminApproveLeaveDisabled(
    _req: Request,
    ctx: { params: Promise<{ id: string }> }
) {
    try {
        const adminPayload = await requireAdmin();
        const adminUser = await prisma.admins.findUnique({
            where: { username: adminPayload.emp_id },
            select: { full_name: true, username: true }
        });
        const adminName = adminUser?.full_name || adminPayload.emp_id;

        const { id } = await ctx.params;
        if (!id) return NextResponse.json({ ok: false, error: "BAD_ID" }, { status: 400 });

        // ✅ Guard: Prevent duplicate approvals
        const existing = await prisma.leave_requests.findUnique({ where: { id }, select: { status: true } });
        if (!existing) return NextResponse.json({ ok: false, error: "NOT_FOUND" }, { status: 404 });
        if (existing.status !== "pending" && existing.status !== "pending_hr" && existing.status !== "pending_management") {
            return NextResponse.json({ ok: false, error: "ALREADY_PROCESSED", current_status: existing.status }, { status: 409 });
        }

        const updated = await prisma.leave_requests.update({
            where: { id },
            data: {
                status: "approved",
                approved_by: adminPayload.emp_id,
                approved_at: new Date(),
            },
            select: { id: true, status: true, approved_by: true, approved_at: true, emp_id: true, name: true, leave_type: true, start_at: true, end_at: true, days: true, minutes: true, reason: true, supervisor_id: true, handover_person: true },
        });

        // ✅ Notify employee via LINE Flex Message that HR has approved
        const employee = await prisma.employees.findUnique({
            where: { emp_id: updated.emp_id },
            select: { line_user_id: true, nickname: true },
        });

        const { formatName } = await import("@/utils/formatName");
        const empDisplayName = formatName(updated.name, employee?.nickname);

        if (employee?.line_user_id) {
            await sendEmployeeLeaveStatusNotification(employee.line_user_id, {
                empName: empDisplayName,
                leaveType: updated.leave_type,
                startDate: updated.start_at.toLocaleDateString("th-TH", { timeZone: "Asia/Bangkok" }),
                endDate: updated.end_at.toLocaleDateString("th-TH", { timeZone: "Asia/Bangkok" }),
                minutes: updated.minutes,
                reason: updated.reason || "",
                handoverPerson: (updated as any).handover_person || "",
                status: "approved",
                approvedBy: adminName,
            });

        }
        
        // ✅ Final Step: Notify Management Summary
        try {
            const { sendManagementLeaveSummary } = await import("@/utils/lineMessaging");
            const supervisor = await prisma.employees.findUnique({
                where: { emp_id: updated.supervisor_id || (existing as any).supervisor_id || "" },
                select: { name: true }
            });

            await sendManagementLeaveSummary({
                empName: empDisplayName,
                leaveType: updated.leave_type,
                startDate: updated.start_at.toLocaleDateString("th-TH", { timeZone: "Asia/Bangkok" }),
                endDate: updated.end_at.toLocaleDateString("th-TH", { timeZone: "Asia/Bangkok" }),
                minutes: updated.minutes,
                reason: updated.reason || "",
                handoverPerson: (updated as any).handover_person || "",
                supervisorName: supervisor?.name || "ไม่ได้ระบุ",
                hrName: adminName
            });
        } catch (e) {
            console.error("[APPROVE LEAVE] Management summary error:", e);
        }

        return NextResponse.json(jsonSafe({ ok: true, updated }));
    } catch (e: any) {
        console.error("approve error:", e);
        const msg = e instanceof Error ? e.message : "ERROR";
        const status = msg === "UNAUTHORIZED" ? 401 : msg === "FORBIDDEN" ? 403 : 500;
        return NextResponse.json({ ok: false, error: msg }, { status });
    }
}
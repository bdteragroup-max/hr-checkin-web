import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { verifyToken } from "@/lib/jwt";
import { cookies } from "next/headers";

export async function GET() {
    try {
        const token = (await cookies()).get("token")?.value;
        if (!token) return NextResponse.json({ error: "No token" }, { status: 401 });

        let decoded;
        try {
            decoded = verifyToken(token);
        } catch (e) {
            return NextResponse.json({ error: "Invalid token" }, { status: 401 });
        }

        if (!decoded?.emp_id) return NextResponse.json({ error: "Invalid token" }, { status: 401 });

        // Fetch requests from employees where supervisor_id = this user
        const requests = await prisma.ot_requests.findMany({
            where: {
                employee: {
                    supervisor_id: decoded.emp_id
                },
                status: "pending_supervisor"
            },
            include: {
                employee: {
                    select: { name: true, nickname: true, emp_id: true }
                }
            },
            orderBy: { created_at: "desc" }
        });

        // Also fetch history of already approved/rejected ones
        const history = await prisma.ot_requests.findMany({
            where: {
                employee: {
                    supervisor_id: decoded.emp_id
                },
                status: { not: "pending_supervisor" }
            },
            include: {
                employee: {
                    select: { name: true, nickname: true, emp_id: true }
                }
            },
            orderBy: { updated_at: "desc" },
            take: 50
        });

        const formatName = (emp: { name: string; nickname?: string | null }) =>
            emp.nickname ? `${emp.name} (${emp.nickname})` : emp.name;

        const pendingList = requests.map(r => ({ ...r, employee: { ...r.employee, name: formatName(r.employee) } }));
        const historyList = history.map(r => ({ ...r, employee: { ...r.employee, name: formatName(r.employee) } }));

        return NextResponse.json({ pending: pendingList, history: historyList });
    } catch (e: any) {
        return NextResponse.json({ error: e.message }, { status: 500 });
    }
}

export async function PUT(_request: Request) {
    return NextResponse.json(
        {
            ok: false,
            error: "MOVED_TO_HUMANSOFT",
            message: "ระบบการอนุมัติ OT ย้ายไปใช้งานผ่านแอป HumanSoft แล้ว",
        },
        { status: 403 }
    );
}

async function _legacyTeamOtPutDisabled(request: Request) {
    try {
        const token = (await cookies()).get("token")?.value;
        if (!token) return NextResponse.json({ error: "No token" }, { status: 401 });

        let decoded;
        try {
            decoded = verifyToken(token);
        } catch (e) {
            return NextResponse.json({ error: "Invalid token" }, { status: 401 });
        }

        const body = await request.json();
        const { id, status, approved_hours, approved_start_time, approved_end_time } = body;

        if (!id || !status) return NextResponse.json({ error: "Missing fields" }, { status: 400 });

        const reqId = Number(id);

        // Verify that the OT request belongs to a subordinate of this supervisor
        const existing = await prisma.ot_requests.findUnique({
            where: { id: reqId },
            include: { employee: true }
        });

        if (!existing || existing.employee.supervisor_id !== (decoded as any).emp_id) {
            return NextResponse.json({ error: "Unauthorized or not found" }, { status: 403 });
        }

        if (existing.status !== "pending_supervisor") {
            return NextResponse.json({ error: "Request already processed" }, { status: 400 });
        }

        const updateData: any = {
            status: status === "approved" ? "pending_hr" : "rejected",
            approved_at: new Date(),
            supervisor_id: (decoded as any).emp_id
        };

        if (status === "approved") {
            if (approved_hours !== undefined) updateData.approved_hours = Number(approved_hours);
            if (approved_start_time) updateData.approved_start_time = new Date(approved_start_time);
            if (approved_end_time) updateData.approved_end_time = new Date(approved_end_time);
        }

        const supervisor = await prisma.employees.findUnique({
            where: { emp_id: decoded.emp_id },
            select: { name: true }
        });

        const updated = await prisma.ot_requests.update({
            where: { id: reqId },
            data: updateData,
            include: { employee: { select: { name: true, nickname: true, emp_id: true, line_user_id: true, supervisor_id: true } } }
        });

        const empDisplayName = updated.employee.nickname ? `${updated.employee.name} (${updated.employee.nickname})` : updated.employee.name;

        // ✅ LINE Notifications
        if (updated.employee.line_user_id) {
            const { sendEmployeeOtStatusNotification } = await import("@/utils/lineMessaging");
            const { formatDateShortThai, formatTime24h } = await import("@/utils/time");
            sendEmployeeOtStatusNotification(updated.employee.line_user_id, {
                empName: empDisplayName,
                dateFor: formatDateShortThai(updated.date_for),
                startTime: formatTime24h(updated.start_time),
                endTime: formatTime24h(updated.end_time),
                totalHours: Number(updated.total_hours),
                reason: updated.reason || "",
                status: status === "approved" ? "pending_hr" : "rejected",
                approvedBy: supervisor?.name || "หัวหน้างาน"
            }).catch(console.error);
        }

        if (status === "approved") {
            const { sendHrOtNotification } = await import("@/utils/lineMessaging");
            const { formatDateShortThai, formatTime24h } = await import("@/utils/time");
            sendHrOtNotification({
                id: updated.id,
                empName: empDisplayName,
                dateFor: formatDateShortThai(updated.date_for),
                startTime: formatTime24h(updated.start_time),
                endTime: formatTime24h(updated.end_time),
                totalHours: Number(updated.total_hours),
                reason: updated.reason || "",
                supervisorName: supervisor?.name || "หัวหน้างาน"
            }).catch(console.error);
        }

        return NextResponse.json(updated);
    } catch (e: any) {
        return NextResponse.json({ error: e.message }, { status: 500 });
    }
}

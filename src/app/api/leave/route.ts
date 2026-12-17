import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { cookies } from "next/headers";
import { verifyToken } from "@/lib/jwt";
import crypto from "crypto";
import { sendLeaveApprovalFlexMessage, sendManagementLeaveApprovalMessage } from "@/utils/lineMessaging";
import { calcWorkingMinutes } from "@/utils/time";
import { formatName } from "@/utils/formatName";

export const runtime = "nodejs";

type TokenPayload = { emp_id: string; role: "employee" | "admin" };

type LeaveTypeDef = {
    id: string;
    name: string;
    max_days?: number; // ต่อครั้ง/ต่อปี (ใช้เป็น guideline)
    gender?: "M" | "F" | "ANY";
    note?: string;
    advance_notice?: number; // in days
};

const LEAVE_TYPES: LeaveTypeDef[] = [
    { id: "annual", name: "ลาพักร้อน", gender: "ANY", note: "เริ่ม 6 วัน/ปี ปรับตามอายุงาน", advance_notice: 30 },
    { id: "sick", name: "ลาป่วย", gender: "ANY", note: "ลาป่วย > 2 วันทำงาน ต้องแนบเอกสาร", advance_notice: 0 },
    { id: "personal", name: "ลากิจ", gender: "ANY", advance_notice: 3 },
    { id: "emergency", name: "ลากรณีฉุกเฉิน", gender: "ANY", advance_notice: 0 },
    { id: "business", name: "ปฏิบัติงานนอกสถานที่ (Trip Mode)", gender: "ANY", advance_notice: 0 },
    { id: "unpaid", name: "ลาไม่รับค่าจ้าง", gender: "ANY", advance_notice: 0 },

    { id: "maternity", name: "ลาคลอด", gender: "F", max_days: 120, advance_notice: 30 },
    { id: "paternity", name: "ลาดูแลภรรยาคลอดบุตร", gender: "M", max_days: 15, advance_notice: 15 },
    { id: "ordination", name: "ลาบวช", gender: "M", max_days: 15, advance_notice: 0 },
    { id: "holiday_swap", name: "สลับวันหยุด", gender: "ANY", note: "สลับวันทำงานกับวันหยุด (ไม่มี OT สำหรับพนักงานเงินเดือน >20k)", advance_notice: 0 },
];

function toDateKeyBangkok(d: Date) {
    // date key by Bangkok date
    const s = new Date(d.toLocaleString("en-US", { timeZone: "Asia/Bangkok" }));
    const y = s.getFullYear();
    const m = String(s.getMonth() + 1).padStart(2, "0");
    const day = String(s.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
}

function isWeekendBangkok(dateKeyYYYYMMDD: string) {
    const [y, m, d] = dateKeyYYYYMMDD.split("-").map(Number);
    const dt = new Date(y, m - 1, d);
    const dow = dt.getDay(); // 0 Sun 6 Sat
    return dow === 0; // Only Sunday is considered a weekend/day off
}

async function countWorkingDaysBangkokInclusive(startAt: Date, endAt: Date) {
    const startKey = toDateKeyBangkok(startAt);
    const endKey = toDateKeyBangkok(endAt);

    const start = new Date(`${startKey}T00:00:00`);
    const end = new Date(`${endKey}T00:00:00`);

    const holidays = await prisma.holidays.findMany({
        where: { date: { gte: start, lte: end } },
        select: { date: true },
    });

    const holidaySet = new Set(holidays.map((h) => {
        const d = new Date(h.date);
        const y = d.getFullYear();
        const m = String(d.getMonth() + 1).padStart(2, "0");
        const day = String(d.getDate()).padStart(2, "0");
        return `${y}-${m}-${day}`;
    }));

    let days = 0;
    for (let cur = new Date(start); cur <= end; cur.setDate(cur.getDate() + 1)) {
        const y = cur.getFullYear();
        const m = String(cur.getMonth() + 1).padStart(2, "0");
        const day = String(cur.getDate()).padStart(2, "0");
        const key = `${y}-${m}-${day}`;
        if (isWeekendBangkok(key)) continue;
        if (holidaySet.has(key)) continue;
        days += 1;
    }
    return days;
}

/**
 * Calculates net working minutes (DEPRECATED - use calcWorkingMinutes from @/utils/time)
 */
function calcMinutes(startAt: Date, endAt: Date, holidayDates: string[] = []) {
    return calcWorkingMinutes(startAt, endAt, holidayDates);
}

export async function calculateEntitlements(empId: string, hireDate: Date | null, isOnTrial: boolean = false, baseDate: Date = new Date()) {
    const now = baseDate;
    const currentYear = now.getFullYear();
    const endOfYear = new Date(currentYear, 11, 31, 23, 59, 59);

    let years = 0;
    if (hireDate) {
        const msInYear = 365.25 * 24 * 3600 * 1000;
        years = (now.getTime() - hireDate.getTime()) / msInYear;
    }

    // Get all defined entitlements
    const definedEntitlements = await prisma.leave_entitlements.findMany({
        orderBy: { min_years: 'desc' }
    });

    const quotas: Record<string, number> = {};

    // Annual Leave calculation (Special Rules)
    const annualTier = definedEntitlements.filter(e => e.leave_type_id === 'annual');
    if (years >= 1 && hireDate) {
        // Rule: After 1st year completion, calculate service years as of Dec 31 of this year
        const yearsAtEndOfYear = (endOfYear.getTime() - hireDate.getTime()) / (365.25 * 24 * 3600 * 1000);
        const match = annualTier.find(ent => yearsAtEndOfYear >= ent.min_years);
        if (match) {
            quotas['annual'] = match.days;
        }
    } else {
        quotas['annual'] = 0;
    }

    // Rule: Employees on trial cannot take Personal/Emergency Leave
    if (isOnTrial) {
        quotas['personal'] = 0;
        quotas['emergency'] = 0;
    }

    const personalQuota = quotas['personal'] ?? 0;

    // Other Leave Types (Standard Rule)
    for (const ent of definedEntitlements) {
        if (ent.leave_type_id === 'annual') continue;
        if (ent.leave_type_id === 'personal') {
            if (years >= ent.min_years) {
                if (!('personal' in quotas)) {
                    quotas['personal'] = ent.days;
                    quotas['emergency'] = ent.days;
                }
            }
            continue;
        }
        if (years >= ent.min_years) {
            if (!(ent.leave_type_id in quotas)) {
                quotas[ent.leave_type_id] = ent.days;
            }
        }
    }

    // Get used days for the current year
    const startOfCurrentYear = new Date(currentYear, 0, 1);
    const endOfCurrentYear = new Date(currentYear, 11, 31, 23, 59, 59, 999);

    const usedLeaves = await prisma.leave_requests.findMany({
        where: {
            emp_id: empId,
            status: { in: ["pending", "approved", "pending_supervisor", "pending_hr", "pending_management"] },
            start_date: { gte: startOfCurrentYear },
            end_date: { lte: endOfCurrentYear }
        },
        select: { leave_type_id: true, days: true, minutes: true }
    });

    const used: Record<string, number> = {};
    for (const req of usedLeaves) {
        // Use minutes as the primary source of truth for used leave
        const mins = req.minutes || (req.days * 480);
        used[req.leave_type_id] = (used[req.leave_type_id] || 0) + mins;
    }

    // Combine used minutes for Personal and Emergency
    const combinedUsed = (used['personal'] || 0) + (used['emergency'] || 0);
    used['personal'] = combinedUsed;
    used['emergency'] = combinedUsed;

    // Convert all quotas to minutes (1 day = 480 minutes)
    const quotasInMinutes: Record<string, number> = {};
    for (const [id, days] of Object.entries(quotas)) {
        quotasInMinutes[id] = days * 480;
    }

    return { quotas: quotasInMinutes, used };
}

export async function GET() {
    const token = (await cookies()).get("token")?.value;
    if (!token) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });

    let p: TokenPayload;
    try {
        p = verifyToken(token) as TokenPayload;
    } catch {
        return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
    }

    const emp = await prisma.employees.findUnique({
        where: { emp_id: p.emp_id },
        select: { 
            emp_id: true, name: true, gender: true, hire_date: true, 
            supervisor_id: true, is_on_trial: true, department_id: true,
            salary_type: true, base_salary: true
        },
    });
    if (!emp) return NextResponse.json({ error: "EMP_NOT_FOUND" }, { status: 404 });

    const { quotas, used } = await calculateEntitlements(emp.emp_id, emp.hire_date, emp.is_on_trial);

    // ส่ง types ที่ “ใช้ได้” ตามเพศ และประเภทการจ้างงาน (Daily/Intern)
    const types = LEAVE_TYPES
        .filter((t) => {
            if (t.id === "holiday_swap" && (!emp.base_salary || Number(emp.base_salary) <= 20000)) return false;

            const genderMatch = t.gender === "ANY" || t.gender === emp.gender;
            // Interns (Daily) only allowed Sick and Unpaid
            if (emp.salary_type === "daily") {
                return genderMatch && ["sick", "unpaid"].includes(t.id);
            }
            return genderMatch;
        })
        .map((t) => ({
            id: t.id,
            name: t.name,
            max_days: t.max_days ?? null,
            require_attachment: t.id === "sick", // เงื่อนไขละเอียดจะ validate ตอน POST/trigger
            note: t.note ?? null,
            quota: quotas[t.id] ?? null, // Now in minutes
            used: used[t.id] ?? 0,       // Now in minutes
            advance_notice: t.advance_notice ?? 0,
        }));

    const list = await prisma.leave_requests.findMany({
        where: { emp_id: p.emp_id },
        orderBy: { timestamp: "desc" },
        select: {
            id: true,
            timestamp: true,
            leave_type: true,
            leave_type_id: true,
            start_at: true,
            end_at: true,
            minutes: true,
            days: true,
            status: true,
            reason: true,
            attachment_url: true,
            handover_person: true,
            substitute_date: true,
        },
    });

    // Fetch all active colleagues (allow cross-department handovers)
    let colleagues: string[] = [];
    const matching = await prisma.employees.findMany({
        where: {
            is_active: true,
            emp_id: { not: emp.emp_id }
        },
        select: { name: true, nickname: true },
        orderBy: { name: 'asc' }
    });
    
    // Ensure unique names to prevent React duplicate key errors
    colleagues = Array.from(new Set(matching.map(m => {
        if (m.nickname) return `${m.name} (${m.nickname})`;
        return m.name;
    })));

    return NextResponse.json({ ok: true, types, list, colleagues });
}

export async function POST(_req: Request) {
    return NextResponse.json(
        {
            ok: false,
            error: "MOVED_TO_HUMANSOFT",
            message: "ระบบการยื่นใบลาย้ายไปใช้งานผ่านแอป HumanSoft แล้ว",
        },
        { status: 403 }
    );
}

async function _legacyLeavePostDisabled(req: Request) {
    const token = (await cookies()).get("token")?.value;
    if (!token) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });

    let p: TokenPayload;
    try {
        p = verifyToken(token) as TokenPayload;
    } catch {
        return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
    }

    const body = await req.json().catch(() => ({}));
    const leave_type_id = String(body?.leave_type_id || "").trim();
    const start_at_s = String(body?.start_at || "").trim();
    const end_at_s = String(body?.end_at || "").trim();
    const reason = body?.reason ? String(body.reason) : null;
    const attachment_url = body?.attachment_url ? String(body.attachment_url) : null;
    const handover_person = String(body?.handover_person || "").trim();
    const substitute_date_s = body?.substitute_date ? String(body.substitute_date).trim() : null;

    if (!leave_type_id || !start_at_s || !end_at_s || !handover_person) {
        return NextResponse.json({ error: "MISSING_FIELDS" }, { status: 400 });
    }
    
    if (leave_type_id === "holiday_swap" && !substitute_date_s) {
        return NextResponse.json({ error: "MISSING_SUBSTITUTE_DATE" }, { status: 400 });
    }
    
    if (!reason || reason.trim() === "") {
        return NextResponse.json({ error: "MISSING_REASON" }, { status: 400 });
    }

    const def = LEAVE_TYPES.find((x) => x.id === leave_type_id);
    if (!def) return NextResponse.json({ error: "INVALID_LEAVE_TYPE" }, { status: 400 });

    const startAt = new Date(start_at_s);
    const endAt = new Date(end_at_s);
    if (Number.isNaN(startAt.getTime()) || Number.isNaN(endAt.getTime())) {
        return NextResponse.json({ error: "INVALID_DATETIME" }, { status: 400 });
    }
    if (endAt < startAt) return NextResponse.json({ error: "END_BEFORE_START" }, { status: 400 });

    let substituteDate: Date | null = null;
    if (leave_type_id === "holiday_swap" && substitute_date_s) {
        substituteDate = new Date(substitute_date_s);
        if (Number.isNaN(substituteDate.getTime())) {
            return NextResponse.json({ error: "INVALID_DATETIME" }, { status: 400 });
        }
    }

    const emp = await prisma.employees.findUnique({
        where: { emp_id: p.emp_id },
        select: { 
            emp_id: true, name: true, nickname: true, gender: true, hire_date: true, 
            supervisor_id: true, is_on_trial: true, line_user_id: true, 
            salary_type: true, base_salary: true,
            supervisor: { select: { line_user_id: true } },
            departments: { select: { name: true } }
        },
    });
    if (!emp) return NextResponse.json({ error: "EMP_NOT_FOUND" }, { status: 404 });

    // Rule: Check probation for Leave of Absence (personal/emergency) - NOT ALLOWED
    if ((leave_type_id === "personal" || leave_type_id === "emergency") && emp.is_on_trial) {
        return NextResponse.json({ error: "PROBATION_PERSONAL_NOT_ALLOWED" }, { status: 403 });
    }

    if (leave_type_id === "holiday_swap" && (!emp.base_salary || Number(emp.base_salary) <= 20000)) {
        return NextResponse.json({ error: "HOLIDAY_SWAP_NOT_ALLOWED" }, { status: 403 });
    }

    // Rule: Interns (Daily) only allowed Sick and Unpaid
    if (emp.salary_type === "daily" && !["sick", "unpaid"].includes(leave_type_id)) {
        return NextResponse.json({ error: "INTERN_LEAVE_NOT_ALLOWED" }, { status: 403 });
    }

    // Enforce advance notice based on Thailand timezone calendar day difference
    if (def.advance_notice && def.advance_notice > 0) {
        const nowForNotice = new Date();
        const startNoticeDate = new Date(startAt.toLocaleString("en-US", { timeZone: "Asia/Bangkok" }));
        const currentDate = new Date(nowForNotice.toLocaleString("en-US", { timeZone: "Asia/Bangkok" }));

        startNoticeDate.setHours(0, 0, 0, 0);
        currentDate.setHours(0, 0, 0, 0);

        const noticeDays = Math.floor((startNoticeDate.getTime() - currentDate.getTime()) / (1000 * 3600 * 24));
        if (noticeDays < def.advance_notice) {
            return NextResponse.json({ error: "ADVANCE_NOTICE_REQUIRED", required_days: def.advance_notice, days: noticeDays }, { status: 400 });
        }
    }

    // กรองตามเพศ (ชั้น API อีกชั้น)
    if (def.gender && def.gender !== "ANY" && def.gender !== (emp.gender as any)) {
        return NextResponse.json({ error: "GENDER_NOT_ALLOWED" }, { status: 403 });
    }

    // กันช่วงเวลาซ้อนกัน (pending/approved) แบบ timestamptz
    const overlap = await prisma.leave_requests.findFirst({
        where: {
            emp_id: p.emp_id,
            status: { in: ["pending", "approved", "pending_supervisor", "pending_hr", "pending_management"] },
            AND: [{ start_at: { lte: endAt } }, { end_at: { gte: startAt } }],
        },
        select: { id: true },
    });
    if (overlap) return NextResponse.json({ error: "OVERLAP_LEAVE" }, { status: 409 });

    const holidays = await prisma.holidays.findMany({ select: { date: true } });
    const holidayDates = holidays.map(h => toDateKeyBangkok(h.date));

    const minutes = calcMinutes(startAt, endAt, holidayDates);
    if (minutes <= 0) return NextResponse.json({ error: "ZERO_MINUTES" }, { status: 400 });

    const days = await countWorkingDaysBangkokInclusive(startAt, endAt);
    if (days <= 0) return NextResponse.json({ error: "ZERO_WORKING_DAYS" }, { status: 400 });

    // เงื่อนไข: ลาป่วยเกิน 2 วันทำงาน (>=3) ต้องแนบเอกสาร
    if (leave_type_id === "sick" && days >= 3 && (!attachment_url || attachment_url.trim().length === 0)) {
        return NextResponse.json({ error: "SICK_ATTACHMENT_REQUIRED", days }, { status: 400 });
    }

    // Rule: Personal leave is limited to a maximum of 3 consecutive days
    if (leave_type_id === "personal" && days > 3) {
        return NextResponse.json({ error: "MAX_3_CONSECUTIVE_DAYS", days }, { status: 400 });
    }

    // Quota validation
        const { quotas, used } = await calculateEntitlements(emp.emp_id, emp.hire_date, emp.is_on_trial, startAt);
        
        const quotaMins = quotas[leave_type_id];
        const usedMins = used[leave_type_id] || 0;

        // If there is an entitlement definition for this type
        if (leave_type_id in quotas) {
            const entMins = quotaMins;
            const alreadyUsedMins = usedMins;
            if (minutes + alreadyUsedMins > entMins) {
                const remainingMins = Math.max(0, entMins - alreadyUsedMins);
                return NextResponse.json({ 
                    error: "EXCEED_ENTITLEMENT", 
                    entitlement_mins: entMins, 
                    used_mins: alreadyUsedMins, 
                    remaining_mins: remainingMins, 
                    requested_mins: minutes 
                }, { status: 400 });
            }
        } else if (leave_type_id === "annual") {
            // If annual leave doesn't have an entitlement (e.g. < 1 year and no 0-year policy defined, block it entirely)
            return NextResponse.json({ error: "NO_ENTITLEMENT", entitlement_days: 0 }, { status: 400 });
        }
    const id = `LV-${Date.now()}-${crypto.randomBytes(3).toString("hex")}`; // varchar(30)

    try {
        const initialStatus = emp.supervisor_id ? "pending_supervisor" : "pending_hr";
        const supervisorLineId = emp.supervisor?.line_user_id;

        await prisma.leave_requests.create({
            data: {
                id,
                emp_id: emp.emp_id,
                name: emp.name,
                leave_type_id,
                leave_type: def.name,
                start_at: startAt,
                end_at: endAt,
                minutes,
                start_date: new Date(toDateKeyBangkok(startAt)),
                end_date: new Date(toDateKeyBangkok(endAt)),
                days,
                reason,
                attachment_url,
                status: initialStatus,
                supervisor_id: emp.supervisor_id || null,
                handover_person,
                substitute_date: substituteDate,
            },
        });

        const { 
            sendLeaveApprovalFlexMessage, 
            sendHrLeaveNotification, 
            sendEmployeeLeaveStatusNotification 
        } = await import("@/utils/lineMessaging");

        // ✅ 1. Has Supervisor -> Notify Supervisor
        const empDisplayName = formatName(emp.name, (emp as any).nickname);
        if (supervisorLineId) {
            sendLeaveApprovalFlexMessage(supervisorLineId, {
                id,
                empName: empDisplayName,
                leaveType: def.name,
                startDate: startAt.toLocaleDateString("th-TH", { timeZone: "Asia/Bangkok" }),
                endDate: endAt.toLocaleDateString("th-TH", { timeZone: "Asia/Bangkok" }),
                minutes,
                reason: reason || "",
                handoverPerson: handover_person,
                quotaMins: ["annual", "personal", "sick"].includes(leave_type_id) ? quotas[leave_type_id] : undefined,
                usedMins: ["annual", "personal", "sick"].includes(leave_type_id) ? used[leave_type_id] : undefined
            }).catch(console.error);

            // Notify Employee
            sendEmployeeLeaveStatusNotification(emp.line_user_id || "", {
                empName: empDisplayName,
                leaveType: def.name,
                startDate: startAt.toLocaleDateString("th-TH", { timeZone: "Asia/Bangkok" }),
                endDate: endAt.toLocaleDateString("th-TH", { timeZone: "Asia/Bangkok" }),
                minutes,
                reason: reason || "",
                handoverPerson: handover_person,
                status: "pending_supervisor",
            }).catch(console.error);

        // ✅ 2. No Supervisor -> Notify HR Directly
        } else {
            sendHrLeaveNotification({
                id,
                empName: empDisplayName,
                leaveType: def.name,
                startDate: startAt.toLocaleDateString("th-TH", { timeZone: "Asia/Bangkok" }),
                endDate: endAt.toLocaleDateString("th-TH", { timeZone: "Asia/Bangkok" }),
                minutes,
                reason: reason || "",
                handoverPerson: handover_person,
                supervisorName: "ไม่มี (ส่งตรงถึง HR)",
                quotaMins: ["annual", "personal", "sick"].includes(leave_type_id) ? quotas[leave_type_id] : undefined,
                usedMins: ["annual", "personal", "sick"].includes(leave_type_id) ? used[leave_type_id] : undefined
            }).catch(console.error);

            // Notify Employee
            sendEmployeeLeaveStatusNotification(emp.line_user_id || "", {
                empName: empDisplayName,
                leaveType: def.name,
                startDate: startAt.toLocaleDateString("th-TH", { timeZone: "Asia/Bangkok" }),
                endDate: endAt.toLocaleDateString("th-TH", { timeZone: "Asia/Bangkok" }),
                minutes,
                reason: reason || "",
                handoverPerson: handover_person,
                status: "pending_hr",
            }).catch(console.error);
        }

        // ✅ 3. Notify TE64002 if department is Production or Technical
        if (emp.departments?.name === "Production" || emp.departments?.name === "Technical") {
            const te = await prisma.employees.findUnique({ where: { emp_id: "TE64002" }, select: { line_user_id: true } });
            if (te?.line_user_id) {
                const { sendDepartmentLeaveNotification } = await import("@/utils/lineMessaging");
                sendDepartmentLeaveNotification(te.line_user_id, {
                    empName: empDisplayName,
                    leaveType: def.name,
                    startDate: startAt.toLocaleDateString("th-TH", { timeZone: "Asia/Bangkok" }),
                    endDate: endAt.toLocaleDateString("th-TH", { timeZone: "Asia/Bangkok" }),
                    minutes,
                    reason: reason || "",
                    departmentName: emp.departments.name
                }).catch(console.error);
            }
        }

        // ✅ 4. Notify TP69044 for all employee leave requests
        const tp = await prisma.employees.findUnique({ where: { emp_id: "TP69044" }, select: { line_user_id: true } });
        if (tp?.line_user_id) {
            const { sendDepartmentLeaveNotification } = await import("@/utils/lineMessaging");
            sendDepartmentLeaveNotification(tp.line_user_id, {
                empName: empDisplayName,
                leaveType: def.name,
                startDate: startAt.toLocaleDateString("th-TH", { timeZone: "Asia/Bangkok" }),
                endDate: endAt.toLocaleDateString("th-TH", { timeZone: "Asia/Bangkok" }),
                minutes,
                reason: reason || "",
                departmentName: emp.departments?.name || "-"
            }).catch(console.error);
        }
    } catch (e: any) {
        console.error("LEAVE API ERROR:", e);
        // ถ้า trigger DB โยน error จะมาเข้าตรงนี้
        const msg = String(e?.message || "");
        if (msg.includes("SICK_ATTACHMENT_REQUIRED")) {
            return NextResponse.json({ error: "SICK_ATTACHMENT_REQUIRED", days }, { status: 400 });
        }
        if (msg.includes("GENDER_NOT_ALLOWED_MATERNITY") || msg.includes("GENDER_NOT_ALLOWED_ORDINATION") || msg.includes("GENDER_NOT_ALLOWED_PATERNITY")) {
            return NextResponse.json({ error: "GENDER_NOT_ALLOWED" }, { status: 403 });
        }
        return NextResponse.json({ error: "DB_ERROR", details: msg, stack: e?.stack }, { status: 500 });
    }

    return NextResponse.json({ ok: true, id, days, minutes });
}


export async function PUT(_req: Request) {
    return NextResponse.json(
        {
            ok: false,
            error: "MOVED_TO_HUMANSOFT",
            message: "ระบบการแก้ไขใบลาย้ายไปใช้งานผ่านแอป HumanSoft แล้ว",
        },
        { status: 403 }
    );
}

async function _legacyLeavePutDisabled(req: Request) {
    const token = (await cookies()).get("token")?.value;
    if (!token) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });

    let p: TokenPayload;
    try {
        p = verifyToken(token) as TokenPayload;
    } catch {
        return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
    }

    const body = await req.json().catch(() => ({}));
    const id = String(body?.id || "").trim();
    if (!id) return NextResponse.json({ error: "MISSING_ID" }, { status: 400 });

    const existing = await prisma.leave_requests.findUnique({ where: { id } });
    if (!existing) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
    if (existing.emp_id !== p.emp_id) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 403 });
    if (!existing.status.startsWith("pending")) return NextResponse.json({ error: "CANNOT_EDIT_APPROVED" }, { status: 400 });

    const leave_type_id = String(body?.leave_type_id || "").trim();
    const start_at_s = String(body?.start_at || "").trim();
    const end_at_s = String(body?.end_at || "").trim();
    const reason = body?.reason ? String(body.reason) : null;
    const attachment_url = body?.attachment_url !== undefined ? (body.attachment_url ? String(body.attachment_url) : null) : existing.attachment_url;
    const handover_person = body?.handover_person !== undefined ? String(body.handover_person).trim() : (existing as any).handover_person;
    const substitute_date_s = body?.substitute_date !== undefined ? (body.substitute_date ? String(body.substitute_date).trim() : null) : (existing as any).substitute_date?.toISOString();

    if (!handover_person) return NextResponse.json({ error: "MISSING_HANDOVER_PERSON" }, { status: 400 });
    
    if (leave_type_id === "holiday_swap" && !substitute_date_s) {
        return NextResponse.json({ error: "MISSING_SUBSTITUTE_DATE" }, { status: 400 });
    }
    
    if (!reason || reason.trim() === "") {
        return NextResponse.json({ error: "MISSING_REASON" }, { status: 400 });
    }

    const def = LEAVE_TYPES.find((x) => x.id === leave_type_id);
    if (!def) return NextResponse.json({ error: "INVALID_LEAVE_TYPE" }, { status: 400 });

    const startAt = new Date(start_at_s);
    const endAt = new Date(end_at_s);
    if (Number.isNaN(startAt.getTime()) || Number.isNaN(endAt.getTime())) {
        return NextResponse.json({ error: "INVALID_DATETIME" }, { status: 400 });
    }
    if (endAt < startAt) return NextResponse.json({ error: "END_BEFORE_START" }, { status: 400 });

    let substituteDate: Date | null = null;
    if (leave_type_id === "holiday_swap" && substitute_date_s) {
        substituteDate = new Date(substitute_date_s);
        if (Number.isNaN(substituteDate.getTime())) {
            return NextResponse.json({ error: "INVALID_DATETIME" }, { status: 400 });
        }
    }

    const emp = await prisma.employees.findUnique({
        where: { emp_id: p.emp_id },
        select: { 
            emp_id: true, 
            name: true, 
            nickname: true,
            gender: true, 
            hire_date: true, 
            supervisor_id: true, 
            is_on_trial: true,
            line_user_id: true,
            salary_type: true,
            base_salary: true,
            supervisor: { select: { line_user_id: true } },
            departments: { select: { name: true } }
        },
    });
    if (!emp) return NextResponse.json({ error: "EMP_NOT_FOUND" }, { status: 404 });

    if ((leave_type_id === "personal" || leave_type_id === "emergency") && emp.is_on_trial) {
        return NextResponse.json({ error: "PROBATION_PERSONAL_NOT_ALLOWED" }, { status: 403 });
    }

    if (leave_type_id === "holiday_swap" && (!emp.base_salary || Number(emp.base_salary) <= 20000)) {
        return NextResponse.json({ error: "HOLIDAY_SWAP_NOT_ALLOWED" }, { status: 403 });
    }

    if (def.advance_notice && def.advance_notice > 0) {
        const nowForNotice = new Date();
        const startNoticeDate = new Date(startAt.toLocaleString("en-US", { timeZone: "Asia/Bangkok" }));
        const currentDate = new Date(nowForNotice.toLocaleString("en-US", { timeZone: "Asia/Bangkok" }));

        startNoticeDate.setHours(0, 0, 0, 0);
        currentDate.setHours(0, 0, 0, 0);

        const noticeDays = Math.floor((startNoticeDate.getTime() - currentDate.getTime()) / (1000 * 3600 * 24));
        if (noticeDays < def.advance_notice) {
            return NextResponse.json({ error: "ADVANCE_NOTICE_REQUIRED", required_days: def.advance_notice, days: noticeDays }, { status: 400 });
        }
    }

    if (def.gender && def.gender !== "ANY" && def.gender !== (emp.gender as any)) {
        return NextResponse.json({ error: "GENDER_NOT_ALLOWED" }, { status: 403 });
    }

    const overlap = await prisma.leave_requests.findFirst({
        where: {
            id: { not: id },
            emp_id: p.emp_id,
            status: { in: ["pending", "approved", "pending_supervisor", "pending_hr"] },
            AND: [{ start_at: { lte: endAt } }, { end_at: { gte: startAt } }],
        },
        select: { id: true },
    });
    if (overlap) return NextResponse.json({ error: "OVERLAP_LEAVE" }, { status: 409 });

    const holidays = await prisma.holidays.findMany({ select: { date: true } });
    const holidayDates = holidays.map(h => toDateKeyBangkok(h.date));

    const minutes = calcMinutes(startAt, endAt, holidayDates);
    if (minutes <= 0) return NextResponse.json({ error: "ZERO_MINUTES" }, { status: 400 });

    const days = await countWorkingDaysBangkokInclusive(startAt, endAt);
    if (days <= 0) return NextResponse.json({ error: "ZERO_WORKING_DAYS" }, { status: 400 });

    if (leave_type_id === "sick" && days >= 3 && (!attachment_url || attachment_url.trim().length === 0)) {
        return NextResponse.json({ error: "SICK_ATTACHMENT_REQUIRED", days }, { status: 400 });
    }

    if (leave_type_id === "personal" && days > 3) {
        return NextResponse.json({ error: "MAX_3_CONSECUTIVE_DAYS", days }, { status: 400 });
    }

    /* (REMOVED: Partial annual leave allowed)
    if (leave_type_id === "annual") {
        const startH = startAt.getHours();
        const startM = startAt.getMinutes();
        const endH = endAt.getHours();
        const endM = endAt.getMinutes();

        if (startH !== 8 || startM !== 0 || endH !== 17 || endM !== 0) {
            return NextResponse.json({ error: "ANNUAL_FULL_DAYS_ONLY" }, { status: 400 });
        }
    }
    */

    if (["annual", "personal", "sick"].includes(leave_type_id)) {
        const { quotas, used } = await calculateEntitlements(emp.emp_id, emp.hire_date, emp.is_on_trial, startAt);

        if (leave_type_id in quotas) {
            const entMins = quotas[leave_type_id];
            const oldMins = (existing.leave_type_id === leave_type_id) ? (existing.minutes || (existing.days * 480)) : 0;
            const alreadyUsedMins = (used[leave_type_id] || 0) - oldMins;
            
            if (minutes + alreadyUsedMins > entMins) {
                const remainingMins = Math.max(0, entMins - alreadyUsedMins);
                return NextResponse.json({ 
                    error: "EXCEED_ENTITLEMENT", 
                    entitlement_mins: entMins, 
                    used_mins: alreadyUsedMins, 
                    remaining_mins: remainingMins, 
                    requested_mins: minutes 
                }, { status: 400 });
            }
        } else if (leave_type_id === "annual") {
            return NextResponse.json({ error: "NO_ENTITLEMENT", entitlement_days: 0 }, { status: 400 });
        }
    }

    try {
        const initialStatus = emp.supervisor_id ? "pending_supervisor" : "pending_hr";
        const { quotas, used } = await calculateEntitlements(emp.emp_id, emp.hire_date, emp.is_on_trial);

        await prisma.leave_requests.update({
            where: { id },
            data: {
                leave_type_id,
                leave_type: def.name,
                start_at: startAt,
                end_at: endAt,
                minutes,
                start_date: new Date(toDateKeyBangkok(startAt)),
                end_date: new Date(toDateKeyBangkok(endAt)),
                days,
                reason,
                attachment_url,
                handover_person,
                status: initialStatus,
                supervisor_id: emp.supervisor_id || null,
                substitute_date: substituteDate,
            },
        });

        const { 
            sendLeaveApprovalFlexMessage, 
            sendHrLeaveNotification, 
            sendEmployeeLeaveStatusNotification 
        } = await import("@/utils/lineMessaging");

        const supervisorLineId = emp.supervisor?.line_user_id;

        // ✅ Notify Supervisor or HR (similar to POST logic)
        const empDisplayName2 = formatName(emp.name, (emp as any).nickname);
        if (supervisorLineId) {
            sendLeaveApprovalFlexMessage(supervisorLineId, {
                id,
                empName: empDisplayName2,
                leaveType: def.name,
                startDate: startAt.toLocaleDateString("th-TH", { timeZone: "Asia/Bangkok" }),
                endDate: endAt.toLocaleDateString("th-TH", { timeZone: "Asia/Bangkok" }),
                minutes,
                reason: reason || "",
                handoverPerson: handover_person,
                quotaMins: ["annual", "personal", "sick"].includes(leave_type_id) ? quotas[leave_type_id] : undefined,
                usedMins: ["annual", "personal", "sick"].includes(leave_type_id) ? used[leave_type_id] : undefined
            }, false, undefined, true).catch(console.error); // isModified = true

            sendEmployeeLeaveStatusNotification(emp.line_user_id || "", {
                empName: empDisplayName2,
                leaveType: def.name,
                startDate: startAt.toLocaleDateString("th-TH", { timeZone: "Asia/Bangkok" }),
                endDate: endAt.toLocaleDateString("th-TH", { timeZone: "Asia/Bangkok" }),
                minutes,
                reason: reason || "",
                handoverPerson: handover_person,
                status: "pending_supervisor",
            }).catch(console.error);
        } else {
            sendHrLeaveNotification({
                id,
                empName: empDisplayName2,
                leaveType: def.name,
                startDate: startAt.toLocaleDateString("th-TH", { timeZone: "Asia/Bangkok" }),
                endDate: endAt.toLocaleDateString("th-TH", { timeZone: "Asia/Bangkok" }),
                minutes,
                reason: reason || "",
                handoverPerson: handover_person,
                supervisorName: "ไม่มี (ส่งตรงถึง HR)",
                quotaMins: ["annual", "personal", "sick"].includes(leave_type_id) ? quotas[leave_type_id] : undefined,
                usedMins: ["annual", "personal", "sick"].includes(leave_type_id) ? used[leave_type_id] : undefined
            }).catch(console.error);

            sendEmployeeLeaveStatusNotification(emp.line_user_id || "", {
                empName: empDisplayName2,
                leaveType: def.name,
                startDate: startAt.toLocaleDateString("th-TH", { timeZone: "Asia/Bangkok" }),
                endDate: endAt.toLocaleDateString("th-TH", { timeZone: "Asia/Bangkok" }),
                minutes,
                reason: reason || "",
                handoverPerson: handover_person,
                status: "pending_hr",
            }).catch(console.error);
        }

        // ✅ Notify TP69044 for all employee leave requests (modified)
        const tp = await prisma.employees.findUnique({ where: { emp_id: "TP69044" }, select: { line_user_id: true } });
        if (tp?.line_user_id) {
            const { sendDepartmentLeaveNotification } = await import("@/utils/lineMessaging");
            sendDepartmentLeaveNotification(tp.line_user_id, {
                empName: empDisplayName2,
                leaveType: def.name,
                startDate: startAt.toLocaleDateString("th-TH", { timeZone: "Asia/Bangkok" }),
                endDate: endAt.toLocaleDateString("th-TH", { timeZone: "Asia/Bangkok" }),
                minutes,
                reason: reason || "",
                departmentName: emp.departments?.name || "-"
            }, true).catch(console.error);
        }

    } catch (e: any) {
        return NextResponse.json({ error: "DB_ERROR" }, { status: 500 });
    }

    return NextResponse.json({ ok: true, id, days, minutes });
}

export async function DELETE(_req: Request) {
    return NextResponse.json(
        {
            ok: false,
            error: "MOVED_TO_HUMANSOFT",
            message: "ระบบการยกเลิกใบลาย้ายไปใช้งานผ่านแอป HumanSoft แล้ว",
        },
        { status: 403 }
    );
}

async function _legacyLeaveDeleteDisabled(req: Request) {
    const token = (await cookies()).get("token")?.value;
    if (!token) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });

    let p: TokenPayload;
    try {
        p = verifyToken(token) as TokenPayload;
    } catch {
        return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
    }

    const body = await req.json().catch(() => ({}));
    const id = String(body?.id || "").trim();
    if (!id) return NextResponse.json({ error: "MISSING_ID" }, { status: 400 });

    const existing = await prisma.leave_requests.findUnique({ 
        where: { id },
        include: { employees: { select: { name: true, nickname: true, supervisor: { select: { line_user_id: true } } } } }
    });
    if (!existing) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
    if (existing.emp_id !== p.emp_id) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 403 });
    if (!existing.status.startsWith("pending") && existing.status !== "approved") {
        return NextResponse.json({ error: "CANNOT_CANCEL_COMPLETED" }, { status: 400 });
    }

    // ✅ Only allow cancelling FUTURE leave requests
    if (existing.start_at < new Date()) {
        return NextResponse.json({ error: "CANNOT_CANCEL_PAST_LEAVE" }, { status: 400 });
    }

    try {
        await prisma.leave_requests.update({
            where: { id },
            data: { status: "cancelled" }
        });

        const { sendLeaveCancelledNotification } = await import("@/utils/lineMessaging");
        
        const hrLineUserId = process.env.HR_LINE_USER_ID;
        const supervisorLineId = existing.employees?.supervisor?.line_user_id;

        const noticeData = {
            empName: formatName(existing.employees?.name || existing.name, (existing.employees as any)?.nickname),
            leaveType: existing.leave_type,
            startDate: existing.start_at.toLocaleDateString("th-TH", { timeZone: "Asia/Bangkok" }),
            endDate: existing.end_at.toLocaleDateString("th-TH", { timeZone: "Asia/Bangkok" }),
            minutes: existing.minutes,
            reason: existing.reason || "",
        };

        // Notify Supervisor
        if (supervisorLineId) {
            sendLeaveCancelledNotification(supervisorLineId, noticeData).catch(console.error);
        }
        // Notify HR
        if (hrLineUserId) {
            sendLeaveCancelledNotification(hrLineUserId, noticeData).catch(console.error);
        }
        // Notify TP69044
        const tp = await prisma.employees.findUnique({ where: { emp_id: "TP69044" }, select: { line_user_id: true } });
        if (tp?.line_user_id) {
            sendLeaveCancelledNotification(tp.line_user_id, noticeData).catch(console.error);
        }

    } catch (e: any) {
        return NextResponse.json({ error: "DB_ERROR" }, { status: 500 });
    }

    return NextResponse.json({ ok: true });
}

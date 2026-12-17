import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAdminOrSupervisor } from "@/lib/adminAuth";
import { adjustCheckinsForLeaves } from "@/utils/checkin";
import { triggerSmartSync } from "@/lib/humansoft";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: Request) {
    try {
        const auth = await requireAdminOrSupervisor();

        const url = new URL(req.url);
        const startMonth = url.searchParams.get("start_month"); // e.g. "2026-01"
        const endMonth = url.searchParams.get("end_month");     // e.g. "2026-03"
        const paramStartDate = url.searchParams.get("start_date"); // e.g. "2026-03-26"
        const paramEndDate = url.searchParams.get("end_date");     // e.g. "2026-04-25"
        const status = url.searchParams.get("status");

        let startDate: Date;
        let endDate: Date;

        if (paramStartDate && paramEndDate) {
            const [sy, sm, sd] = paramStartDate.split("-").map(Number);
            const [ey, em, ed] = paramEndDate.split("-").map(Number);
            startDate = new Date(Date.UTC(sy, sm - 1, sd));
            endDate = new Date(Date.UTC(ey, em - 1, ed));
        } else if (startMonth && endMonth) {
            const [sy, sm] = startMonth.split("-").map(Number);
            const [ey, em] = endMonth.split("-").map(Number);
            startDate = new Date(Date.UTC(sy, sm - 1, 1));
            endDate = new Date(Date.UTC(ey, em, 0));
        } else {
            return NextResponse.json({ ok: false, error: "MISSING_DATE_RANGE" }, { status: 400 });
        }

        const teamOnly = url.searchParams.get("team") === "1";

        const conditions: any[] = [];
        if (auth.isSupervisorOnly || teamOnly) {
            conditions.push({
                OR: [
                    { supervisor_id: auth.emp_id },
                    { secondary_supervisor_id: auth.emp_id },
                    { emp_id: auth.emp_id }
                ]
            });
        }

        if (status === "active") {
            conditions.push({ is_active: true });
        } else if (status === "inactive") {
            conditions.push({ is_active: false });
        } else if (status === "all") {
            // Include all employees
        } else {
            conditions.push({
                OR: [
                    { is_active: true },
                    { resignation_date: { gte: startDate, lte: endDate } }
                ]
            });
        }

        const employeeWhere: any = conditions.length > 0 ? { AND: conditions } : {};

        const [emps, holidaysFetch] = await Promise.all([
            prisma.employees.findMany({
                where: employeeWhere,
                select: {
                    emp_id: true,
                    name: true,
                    nickname: true,
                    branch_id: true,
                    is_active: true,
                    is_checkin_exempt: true,
                    hire_date: true,
                    resignation_date: true,
                },
                orderBy: { emp_id: "asc" },
            }),
            prisma.holidays.findMany({
                where: { date: { gte: startDate, lte: endDate } }
            })
        ]);

        const empIds = emps.map(e => e.emp_id);
        const restrictByEmpIds = Boolean(auth.isSupervisorOnly || teamOnly || (status && status !== "all"));

        let rows: Array<{
            emp_id: string;
            date_key: Date;
            timestamp: Date;
            type: string;
            late_status: string | null;
            late_min: number | null;
        }> = [];
        let leaves: Array<{
            emp_id: string;
            days: number;
            status: string;
            start_date: Date;
            end_date: Date;
            leave_type: string;
            minutes: number;
            start_at: Date;
        }> = [];
        let travels: any[] = [];

        if (empIds.length > 0) {
            const empIdFilter = restrictByEmpIds ? { emp_id: { in: empIds } } : {};

            [rows, leaves] = await Promise.all([
                prisma.checkins.findMany({
                    where: {
                        ...empIdFilter,
                        date_key: { gte: startDate, lte: endDate },
                    },
                    select: { emp_id: true, date_key: true, timestamp: true, type: true, late_status: true, late_min: true },
                }),
                prisma.leave_requests.findMany({
                    where: {
                        ...empIdFilter,
                        start_date: { lte: endDate },
                        end_date: { gte: startDate },
                    },
                    select: { emp_id: true, days: true, status: true, start_date: true, end_date: true, leave_type: true, minutes: true, start_at: true },
                }),
            ]);

            travels = await prisma.travel_claims.findMany({
                where: {
                    ...empIdFilter,
                    status: "approved",
                    date: { lte: endDate },
                    OR: [
                        { end_date: { gte: startDate } },
                        { end_date: null, date: { gte: startDate } }
                    ]
                },
            });
        }

        const holidayDates = new Set(holidaysFetch.map(h => new Date(h.date).toISOString().split("T")[0]));

        // Guard: Today's date in Bangkok
        const nowBKK = new Date(new Date().toLocaleString("en-US", { timeZone: "Asia/Bangkok" }));
        const todayDate = new Date(Date.UTC(nowBKK.getFullYear(), nowBKK.getMonth(), nowBKK.getDate()));
        const effectiveEnd = endDate < todayDate ? endDate : todayDate;

        // Calculate expected Work Days per employee based on hire_date and resignation_date
        const stats: Record<string, {
            leave_days: number;
            pending_leave_days: number;
            leave_details: Array<{ date: string; leave_type: string; days: number; status: string }>;
            late_count: number;
            late_mins: number;
            present_dates: Set<string>;
            travel_dates: Set<string>;
            total_work_days: number;
            under_9h_count: number;
            under_9h_dates: string[];
            over_9h_count: number;
            over_9h_mins: number;
            over_9h_dates: string[];
        }> = {};

        for (const e of emps) {
            let empStartDate = startDate;
            if (e.hire_date && e.hire_date > startDate) {
                empStartDate = e.hire_date;
            }
            
            let empEndDate = effectiveEnd;
            if (e.resignation_date && e.resignation_date < effectiveEnd) {
                empEndDate = e.resignation_date;
            }

            let empTotalWorkDays = 0;
            // Only count if start is before or equal to end
            if (empStartDate <= empEndDate) {
                for (let dt = new Date(empStartDate); dt <= empEndDate; dt.setUTCDate(dt.getUTCDate() + 1)) {
                    if (dt.getUTCDay() === 0) continue; // skip sunday
                    const dStr = dt.toISOString().split("T")[0];
                    if (holidayDates.has(dStr)) continue; // skip public holidays
                    empTotalWorkDays++;
                }
            }

            stats[e.emp_id] = { 
                leave_days: 0, 
                pending_leave_days: 0,
                leave_details: [],
                late_count: 0, 
                late_mins: 0, 
                present_dates: new Set(), 
                travel_dates: new Set(),
                total_work_days: empTotalWorkDays,
                under_9h_count: 0,
                under_9h_dates: [],
                over_9h_count: 0,
                over_9h_mins: 0,
                over_9h_dates: []
            };
        }

        const PENDING_LEAVE_STATUSES = new Set(["pending", "pending_supervisor", "pending_hr", "pending_management"]);

        // Process leaves
        for (const l of leaves) {
            if (!stats[l.emp_id]) continue;

            let daysInPeriod = 0;
            const lStart = new Date(l.start_date);
            const lEnd = new Date(l.end_date);
            const actualStart = lStart < startDate ? startDate : lStart;
            const actualEnd = lEnd > endDate ? endDate : lEnd;

            const coveredDates: string[] = [];
            if (actualStart <= actualEnd) {
                for (let dt = new Date(actualStart); dt <= actualEnd; dt.setUTCDate(dt.getUTCDate() + 1)) {
                    const dStr = dt.toISOString().split("T")[0];
                    if (dt.getUTCDay() !== 0 && !holidayDates.has(dStr)) {
                        daysInPeriod++;
                        coveredDates.push(dStr);
                    }
                }
            }
            
            let trueLeaveDuration = l.days || 0;
            if (l.days === 1 && l.minutes > 0 && l.minutes < 480) {
                trueLeaveDuration = 0.5;
            }

            let finalDaysToAdd = daysInPeriod;
            if (trueLeaveDuration && finalDaysToAdd > trueLeaveDuration) {
                finalDaysToAdd = trueLeaveDuration; 
            }

            const isApproved = l.status === "approved";
            const isPending = PENDING_LEAVE_STATUSES.has(l.status);

            if (isApproved) {
                stats[l.emp_id].leave_days += finalDaysToAdd;
            } else if (isPending) {
                stats[l.emp_id].pending_leave_days += finalDaysToAdd;
            }

            if ((isApproved || isPending) && finalDaysToAdd > 0) {
                const sStr = actualStart.toISOString().split("T")[0];
                const eStr = actualEnd.toISOString().split("T")[0];
                stats[l.emp_id].leave_details.push({
                    date: sStr === eStr ? sStr : `${sStr} ถึง ${eStr}`,
                    leave_type: l.leave_type || "ลา",
                    days: finalDaysToAdd,
                    status: isApproved ? "approved" : "pending"
                });
            }
        }

        // Process travel claims
        for (const t of travels) {
            if (!stats[t.emp_id]) continue;
            let cur = new Date(t.date);
            const endD = t.end_date ? new Date(t.end_date) : new Date(t.date);
            while (cur <= endD) {
                const dStr = cur.toISOString().split("T")[0];
                if (cur >= startDate && cur <= effectiveEnd) {
                    if (cur.getUTCDay() !== 0) { // Only count work days (excluding Sunday)
                        stats[t.emp_id].travel_dates.add(dStr);
                    }
                }
                cur.setDate(cur.getDate() + 1);
            }
        }

        // Process checkins
        const checkins = adjustCheckinsForLeaves(rows, leaves);

        // Daily in and out timestamps per employee for calculating working hours (< 9 hours)
        const empDailyCheckins: Record<string, Record<string, { ins: Date[]; outs: Date[] }>> = {};

        // Track approved leave dates per employee to exclude them from the < 9h calculation
        const approvedLeaveEmpDates = new Set<string>();
        for (const l of leaves) {
            if (l.status === "approved") {
                let cur = new Date(l.start_date);
                const endD = new Date(l.end_date);
                while (cur <= endD) {
                    approvedLeaveEmpDates.add(`${l.emp_id}_${cur.toISOString().split("T")[0]}`);
                    cur.setDate(cur.getDate() + 1);
                }
            }
        }

        for (const r of checkins) {
            if (!stats[r.emp_id] || !r.date_key) continue;
            // Match by date_key string comparison
            const d = new Date(r.date_key).toISOString().split("T")[0];

            if (!empDailyCheckins[r.emp_id]) {
                empDailyCheckins[r.emp_id] = {};
            }
            if (!empDailyCheckins[r.emp_id][d]) {
                empDailyCheckins[r.emp_id][d] = { ins: [], outs: [] };
            }

            const typeStr = String(r.type || "");
            const isOut = typeStr.toLowerCase().includes("-out") || typeStr === "Check-out";
            const isIn = typeStr.toLowerCase().includes("-in") || typeStr === "Trip-Update";

            if (isIn) {
                stats[r.emp_id].present_dates.add(d);
                empDailyCheckins[r.emp_id][d].ins.push(new Date(r.timestamp));

                // Consistency: Skip counting late on Sundays
                const isSunday = r.date_key.getUTCDay() === 0;
                if (!isSunday) {
                    if (r.late_status === "late") {
                        stats[r.emp_id].late_count += 1;
                        if (r.late_min) stats[r.emp_id].late_mins += r.late_min;
                    }
                }
            }
            if (isOut) {
                empDailyCheckins[r.emp_id][d].outs.push(new Date(r.timestamp));
            }
        }

        // Calculate under 9 hours (Monday-Friday, not holiday, not on approved leave, duration < 540 min)
        for (const e of emps) {
            if (e.is_checkin_exempt) continue;
            const empDays = empDailyCheckins[e.emp_id];
            if (!empDays) continue;

            for (const [dStr, daily] of Object.entries(empDays)) {
                if (daily.ins.length === 0 || daily.outs.length === 0) continue;

                const dt = new Date(dStr + "T00:00:00Z");
                const dayOfWeek = dt.getUTCDay();
                // Monday (1) to Friday (5) only (exclude Saturdays & Sundays)
                if (dayOfWeek < 1 || dayOfWeek > 5) continue;
                // Skip public holidays
                if (holidayDates.has(dStr)) continue;
                // Skip approved leave
                if (approvedLeaveEmpDates.has(`${e.emp_id}_${dStr}`)) continue;

                const firstIn = Math.min(...daily.ins.map(t => t.getTime()));
                const lastOut = Math.max(...daily.outs.map(t => t.getTime()));
                const diffMinutes = Math.round((lastOut - firstIn) / 60000);

                if (diffMinutes > 0) {
                    if (diffMinutes < 540) {
                        stats[e.emp_id].under_9h_count += 1;
                        stats[e.emp_id].under_9h_dates.push(dStr);
                    } else if (diffMinutes > 540) {
                        stats[e.emp_id].over_9h_count += 1;
                        stats[e.emp_id].over_9h_mins += (diffMinutes - 540);
                        stats[e.emp_id].over_9h_dates.push(dStr);
                    }
                }
            }
        }

        let totalUnder9h = 0;
        let affectedEmps = 0;
        let totalOver9h = 0;
        let affectedOver9hEmps = 0;
        let totalOver9hMins = 0;

        for (const e of emps) {
            const u = stats[e.emp_id].under_9h_count;
            totalUnder9h += u;
            if (u > 0) affectedEmps++;

            const o = stats[e.emp_id].over_9h_count;
            totalOver9h += o;
            if (o > 0) affectedOver9hEmps++;
            totalOver9hMins += stats[e.emp_id].over_9h_mins;
        }

        // Build summary output
        const summary = emps.map(e => {
            const s = stats[e.emp_id];
            
            // To avoid double-counting, if a travel date also has a checkin, we remove it from present_dates
            // or we just calculate unique present + travel days
            const attendedDates = new Set([...Array.from(s.present_dates), ...Array.from(s.travel_dates)]);
            const travelDays = s.travel_dates.size;

            let attendedWorkDatesCount = 0;
            for (const d of attendedDates) {
                const dt = new Date(d + 'T00:00:00Z');
                if (dt.getUTCDay() !== 0 && !holidayDates.has(d)) {
                    attendedWorkDatesCount++;
                }
            }

            let absences = e.is_checkin_exempt ? 0 : s.total_work_days - attendedWorkDatesCount - s.leave_days;
            if (absences < 0) absences = 0;

            let finalName = e.name;
            if (e.nickname && !finalName.includes(`(${e.nickname})`)) {
                finalName = `${finalName} (${e.nickname})`;
            }

            return {
                emp_id: e.emp_id,
                name: finalName,
                branch_id: e.branch_id,
                is_active: e.is_active,
                is_checkin_exempt: Boolean(e.is_checkin_exempt),
                leave_days: s.leave_days,
                pending_leave_days: s.pending_leave_days,
                leave_details: s.leave_details,
                late_count: s.late_count,
                late_mins: s.late_mins,
                absent_days: absences,
                present_days: s.present_dates.size,
                travel_days: travelDays,
                total_work_days_period: s.total_work_days,
                under_9h_count: s.under_9h_count,
                under_9h_dates: s.under_9h_dates,
                over_9h_count: s.over_9h_count,
                over_9h_mins: s.over_9h_mins,
                over_9h_dates: s.over_9h_dates,
            };
        });

        // Trigger background HumanSoft smart sync AFTER our primary queries finish so it never contends for DB pool connections
        setTimeout(() => {
            triggerSmartSync().catch(() => {});
        }, 2500);

        return NextResponse.json({
            ok: true,
            start_date: startDate,
            end_date: endDate,
            kpi: {
                total_under_9h_count: totalUnder9h,
                affected_employees_count: affectedEmps,
                total_over_9h_count: totalOver9h,
                affected_over_9h_employees_count: affectedOver9hEmps,
                total_over_9h_mins: totalOver9hMins
            },
            summary
        });

    } catch (e: any) {
        console.error("ADMIN_RECORDS_ERROR:", e);
        const msg = e instanceof Error ? e.message : "ERROR";
        const status = msg === "UNAUTHORIZED" ? 401 : msg === "FORBIDDEN" ? 403 : 500;
        return NextResponse.json({ ok: false, error: msg, msg: e.message, stack: e.stack }, { status });
    }
}

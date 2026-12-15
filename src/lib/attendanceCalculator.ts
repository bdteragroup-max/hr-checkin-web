import crypto from "crypto";
import { prisma } from "@/lib/prisma";
import { getApiKey } from "@/lib/humansoft";
import { adjustCheckinsForLeaves } from "@/utils/checkin";

if (typeof process !== "undefined" && process.env) {
    process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0";
}

export interface AttendanceStats {
    periodStart: string;
    periodEnd: string;
    latenessCount: number;
    sickLeaveCount: number;
    personalLeaveCount: number;
    latenessScore: number;
    sickLeaveScore: number;
    personalLeaveScore: number;
    // HumanSoft API comparison & breakdown
    humansoftConnected: boolean;
    hsLatenessCount: number;
    localLatenessCount: number;
    lateDates: string[];
    hsSickLeaveCount: number;
    localSickLeaveCount: number;
    sickLeaveDates: string[];
    hsPersonalLeaveCount: number;
    localPersonalLeaveCount: number;
    personalLeaveDates: string[];
}

interface HsLeaveEntry {
    docId: string;
    category: "sick" | "personal" | "other";
    rawTypeName: string;
    startDate: string; // YYYY-MM-DD
    endDate: string;   // YYYY-MM-DD
    dates: string[];   // YYYY-MM-DD[]
    isMorningHalfDay: boolean;
    isFullDay: boolean;
    days: number;
    reason: string;
}

interface CachedMonthPayload {
    ts: number;
    payload: any;
}

const hsMonthCache = new Map<string, CachedMonthPayload>();
const HS_CACHE_TTL_MS = 60 * 1000; // 60 seconds

function toDateStrBKK(d: Date | string): string {
    if (typeof d === "string") {
        const isoPrefix = d.trim().match(/^(\d{4}-\d{2}-\d{2})/);
        if (isoPrefix) return isoPrefix[1];
        const parsed = new Date(d);
        if (!isNaN(parsed.getTime())) {
            return parsed.toLocaleDateString("sv-SE", { timeZone: "Asia/Bangkok" });
        }
    } else if (d instanceof Date && !isNaN(d.getTime())) {
        // Prisma @db.Date serializes as YYYY-MM-DDT00:00:00.000Z — preserve exact calendar date
        const iso = d.toISOString();
        if (iso.endsWith("T00:00:00.000Z")) {
            return iso.slice(0, 10);
        }
        return d.toLocaleDateString("sv-SE", { timeZone: "Asia/Bangkok" });
    }
    return new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Bangkok" });
}

function enumerateMonths(startStr: string, endStr: string): string[] {
    const [sy, sm] = startStr.slice(0, 7).split("-").map(Number);
    const [ey, em] = endStr.slice(0, 7).split("-").map(Number);
    const months: string[] = [];
    let y = sy;
    let m = sm;
    while (y < ey || (y === ey && m <= em)) {
        months.push(`${y}-${String(m).padStart(2, "0")}`);
        m++;
        if (m > 12) {
            m = 1;
            y++;
        }
        if (months.length > 24) break; // safety guard
    }
    return months;
}

function enumerateDatesBetween(startStr: string, endStr: string): string[] {
    const out: string[] = [];
    const cur = new Date(`${startStr}T00:00:00.000Z`);
    const end = new Date(`${endStr}T00:00:00.000Z`);
    while (cur <= end) {
        out.push(cur.toISOString().slice(0, 10));
        cur.setUTCDate(cur.getUTCDate() + 1);
        if (out.length > 370) break;
    }
    return out;
}

function parseHsTimeMinutes(hhmm?: string | null): number | null {
    if (!hhmm) return null;
    const match = String(hhmm).match(/(\d{1,2}):(\d{2})/);
    if (!match) return null;
    return Number(match[1]) * 60 + Number(match[2]);
}

function classifyLeaveType(raw: string): "sick" | "personal" | "other" {
    const t = (raw || "").trim();
    const lower = t.toLowerCase();
    if (t.includes("ลาป่วย") || t.includes("ป่วย") || lower.includes("sick")) return "sick";
    if (t.includes("ลากิจ") || lower.includes("personal") || lower.includes("leave with paid") || lower.includes("leave without paid")) {
        return "personal";
    }
    return "other";
}

function parseHsDetailDateRange(detail: string, fallbackDate: string): {
    startDate: string;
    endDate: string;
    startMin: number;
    endMin: number;
    reason: string;
} {
    // Format: "ขอลางาน ตั้งแต่วันที่ 07/12/2026 08:00 ถึงวันที่ 07/12/2026 17:00\nหมายเหตุ : ...\n"
    const re = /ตั้งแต่วันที่\s*(\d{2})\/(\d{2})\/(\d{4})\s*(\d{2}):(\d{2})\s*ถึงวันที่\s*(\d{2})\/(\d{2})\/(\d{4})\s*(\d{2}):(\d{2})/;
    const m = (detail || "").match(re);
    const reasonMatch = (detail || "").match(/หมายเหตุ\s*:\s*([^\n\r]*)/);
    const reason = reasonMatch?.[1]?.trim() || "";

    if (!m) {
        return {
            startDate: fallbackDate,
            endDate: fallbackDate,
            startMin: 8 * 60,
            endMin: 17 * 60,
            reason,
        };
    }

    const [, d1, mo1, y1Raw, h1, mi1, d2, mo2, y2Raw, h2, mi2] = m;
    const y1 = Number(y1Raw) > 2400 ? Number(y1Raw) - 543 : Number(y1Raw);
    const y2 = Number(y2Raw) > 2400 ? Number(y2Raw) - 543 : Number(y2Raw);

    return {
        startDate: `${y1}-${mo1}-${d1}`,
        endDate: `${y2}-${mo2}-${d2}`,
        startMin: Number(h1) * 60 + Number(mi1),
        endMin: Number(h2) * 60 + Number(mi2),
        reason,
    };
}

async function fetchHumanSoftDailyInMonth(
    empCode: string,
    ym: string,
    apiKey: string,
    forceRefresh = false
): Promise<any | null> {
    const cacheKey = `${empCode.toUpperCase()}|${ym}`;
    if (!forceRefresh) {
        const cached = hsMonthCache.get(cacheKey);
        if (cached && Date.now() - cached.ts < HS_CACHE_TTL_MS) {
            return cached.payload;
        }
    }

    const baseUrl = process.env.HUMANSOFT_BASE_URL || "https://openapi.humansoft.co.th";
    try {
        const res = await fetch(
            `${baseUrl}/api/v1/open-apis/salary/get-data-filter?path_action=daily_in_month`,
            {
                method: "POST",
                headers: {
                    "Ocp-Apim-Subscription-Key": apiKey,
                    "Content-Type": "application/json",
                },
                body: JSON.stringify({
                    employee_code: empCode,
                    master_salary_month: ym,
                    month: ym,
                    year_month: ym,
                }),
                signal: AbortSignal.timeout(10000),
            }
        );

        const data = await res.json().catch(() => null);
        if (!res.ok || !data || data.code !== 200 || !data.payload) {
            return null;
        }

        hsMonthCache.set(cacheKey, { ts: Date.now(), payload: data.payload });
        return data.payload;
    } catch {
        return null;
    }
}

export async function calculateAttendanceStats(
    emp_id: string,
    start: Date | string,
    end: Date | string,
    options?: { forceRefresh?: boolean }
): Promise<AttendanceStats> {
    const empCode = emp_id.trim().toUpperCase();
    const rawStartStr = toDateStrBKK(start);
    const rawEndStr = toDateStrBKK(end);
    const startStr = rawStartStr <= rawEndStr ? rawStartStr : rawEndStr;
    const endStr = rawStartStr <= rawEndStr ? rawEndStr : rawStartStr;
    const todayStr = toDateStrBKK(new Date());
    const effectiveLateEndStr = endStr < todayStr ? endStr : todayStr;

    const startUTC = new Date(`${startStr}T00:00:00.000Z`);
    const endUTC = new Date(`${endStr}T23:59:59.999Z`);

    // 1. Query Local DB + HumanSoft API in parallel
    const apiKey = getApiKey(empCode);
    const monthsToFetch = apiKey ? enumerateMonths(startStr, endStr) : [];

    const [empRecord, localCheckinsRaw, localLeavesRaw, localHolidays, hsPayloads] = await Promise.all([
        prisma.employees.findFirst({
            where: { emp_id: { equals: empCode, mode: "insensitive" } },
            select: { emp_id: true, name: true, is_checkin_exempt: true },
        }),
        prisma.checkins.findMany({
            where: {
                emp_id: { equals: empCode, mode: "insensitive" },
                date_key: { gte: startUTC, lte: endUTC },
            },
            select: {
                emp_id: true,
                date_key: true,
                timestamp: true,
                type: true,
                late_status: true,
                late_min: true,
                capture_mode: true,
            },
        }),
        prisma.leave_requests.findMany({
            where: {
                emp_id: { equals: empCode, mode: "insensitive" },
                status: "approved",
                start_date: { lte: endUTC },
                end_date: { gte: startUTC },
            },
            select: {
                id: true,
                emp_id: true,
                leave_type_id: true,
                leave_type: true,
                start_date: true,
                end_date: true,
                days: true,
                minutes: true,
            },
        }),
        prisma.holidays.findMany({
            where: { date: { gte: startUTC, lte: endUTC } },
            select: { date: true },
        }),
        monthsToFetch.length > 0 && apiKey
            ? Promise.all(
                monthsToFetch.map(ym =>
                    fetchHumanSoftDailyInMonth(empCode, ym, apiKey, options?.forceRefresh)
                )
            )
            : Promise.resolve([]),
    ]);

    const validHsPayloads = hsPayloads.filter(Boolean);
    const humansoftConnected = validHsPayloads.length > 0;
    const holidayDateSet = new Set(
        localHolidays.map(h => new Date(h.date).toISOString().slice(0, 10))
    );

    // 2. Parse Approved HumanSoft Leaves from documents.time_leave + daily[].absence_flag_lv
    const hsLeavesByDocId = new Map<string, HsLeaveEntry>();

    for (const payload of validHsPayloads) {
        const leaveDocs: any[] = payload?.documents?.time_leave || [];
        for (const doc of leaveDocs) {
            if (!doc || doc.status !== "อนุมัติ" || doc.doc_del_status) continue;
            const docId = String(doc.doc_id || `${doc.work_date}_${doc.header}`);
            const headerStr = String(doc.header || "");
            const quotedMatch = headerStr.match(/"([^"]+)"/);
            const rawTypeName = quotedMatch?.[1] || headerStr;
            const category = classifyLeaveType(rawTypeName);

            const parsed = parseHsDetailDateRange(
                String(doc.detail || ""),
                String(doc.work_date || startStr)
            );

            // Check overlap with [startStr, endStr]
            if (parsed.endDate < startStr || parsed.startDate > endStr) continue;

            const clampedStart = parsed.startDate < startStr ? startStr : parsed.startDate;
            const clampedEnd = parsed.endDate > endStr ? endStr : parsed.endDate;
            const dates = enumerateDatesBetween(clampedStart, clampedEnd);

            const durationMins = Math.max(0, parsed.endMin - parsed.startMin);
            const isSingleDay = parsed.startDate === parsed.endDate;
            const isMorningHalfDay =
                isSingleDay && parsed.startMin <= 9 * 60 && parsed.endMin <= 13 * 60 + 30;
            const isFullDay = !isSingleDay || durationMins >= 6 * 60;
            const days = isSingleDay && !isFullDay ? 0.5 : Math.max(1, dates.length);

            if (!hsLeavesByDocId.has(docId)) {
                hsLeavesByDocId.set(docId, {
                    docId,
                    category,
                    rawTypeName,
                    startDate: clampedStart,
                    endDate: clampedEnd,
                    dates,
                    isMorningHalfDay,
                    isFullDay,
                    days,
                    reason: parsed.reason,
                });
            }
        }

        // Also inspect daily[].absence_flag_lv for calculated leaves without a doc entry
        const dailyList: any[] = payload?.daily || [];
        for (const d of dailyList) {
            const wDate = String(d?.work_date || "");
            if (!wDate || wDate < startStr || wDate > endStr) continue;
            const flag = String(d?.absence_flag_lv || "00");
            const absDays = Number(d?.absence_day || 0);
            if (flag === "00" || absDays <= 0) continue;

            const leaveId = String(d?.time_leave_id || `DAILY_${flag}_${wDate}`);
            if (hsLeavesByDocId.has(leaveId)) continue;

            let category: "sick" | "personal" | "other" = "other";
            let rawTypeName = "ลางาน";
            if (flag === "03") {
                category = "sick";
                rawTypeName = "ลาป่วย";
            } else if (flag === "01" || flag === "02" || flag === "14") {
                category = "personal";
                rawTypeName = "ลากิจ";
            }

            hsLeavesByDocId.set(leaveId, {
                docId: leaveId,
                category,
                rawTypeName,
                startDate: wDate,
                endDate: wDate,
                dates: [wDate],
                isMorningHalfDay: absDays <= 0.5,
                isFullDay: absDays > 0.5,
                days: absDays,
                reason: String(d?.daily_remark || ""),
            });
        }
    }

    // Background sync newly discovered approved HumanSoft sick/personal leaves into local leave_requests
    if (empRecord && hsLeavesByDocId.size > 0) {
        const realEmpId = empRecord.emp_id;
        const realEmpName = empRecord.name;
        for (const entry of hsLeavesByDocId.values()) {
            if (entry.category !== "sick" && entry.category !== "personal") continue;
            const overlapsExistingLocal = localLeavesRaw.some(l => {
                const ls = new Date(l.start_date).toISOString().slice(0, 10);
                const le = new Date(l.end_date).toISOString().slice(0, 10);
                return entry.startDate <= le && entry.endDate >= ls;
            });
            if (overlapsExistingLocal) continue;

            const hash = crypto
                .createHash("sha256")
                .update(`HS|${realEmpId.toUpperCase()}|${entry.startDate}|${entry.endDate}|${entry.category}`)
                .digest("hex")
                .slice(0, 14);
            const synId = `LV-HS-${hash}`;
            const typeName = entry.category === "sick" ? "ลาป่วย" : "ลากิจ";

            prisma.leave_requests
                .upsert({
                    where: { id: synId },
                    create: {
                        id: synId,
                        emp_id: realEmpId,
                        name: realEmpName,
                        leave_type_id: entry.category,
                        leave_type: typeName,
                        start_at: new Date(`${entry.startDate}T08:00:00+07:00`),
                        end_at:
                            entry.days === 0.5
                                ? new Date(`${entry.startDate}T12:00:00+07:00`)
                                : new Date(`${entry.endDate}T17:00:00+07:00`),
                        start_date: new Date(`${entry.startDate}T00:00:00.000Z`),
                        end_date: new Date(`${entry.endDate}T00:00:00.000Z`),
                        days: entry.days,
                        minutes: Math.round(entry.days * 480),
                        reason: entry.reason || "[ดึงข้อมูลวันลาจาก HumanSoft]",
                        status: "approved",
                        approved_by: "HUMANSOFT_SYNC",
                        approved_at: new Date(),
                    },
                    update: {
                        status: "approved",
                        days: entry.days,
                        minutes: Math.round(entry.days * 480),
                    },
                })
                .catch(() => {});
        }
    }

    // 3. Reconcile Leaves (HumanSoft API + Local Web DB without double counting overlapping dates)
    const hsSickEntries = Array.from(hsLeavesByDocId.values()).filter(e => e.category === "sick");
    const hsPersonalEntries = Array.from(hsLeavesByDocId.values()).filter(e => e.category === "personal");

    const hsSickDateSet = new Set<string>(hsSickEntries.flatMap(e => e.dates));
    const hsPersonalDateSet = new Set<string>(hsPersonalEntries.flatMap(e => e.dates));

    const allFullDayLeaveDates = new Set<string>();
    const morningHalfDayLeaveDates = new Set<string>();

    for (const entry of hsLeavesByDocId.values()) {
        for (const d of entry.dates) {
            if (entry.isFullDay) allFullDayLeaveDates.add(d);
            else if (entry.isMorningHalfDay) morningHalfDayLeaveDates.add(d);
        }
    }

    let localOnlySickCount = 0;
    let localRawSickCount = 0;
    const localOnlySickDates: string[] = [];

    let localOnlyPersonalCount = 0;
    let localRawPersonalCount = 0;
    const localOnlyPersonalDates: string[] = [];

    for (const l of localLeavesRaw) {
        const lTypeId = String(l.leave_type_id || "").toLowerCase();
        const lTypeName = String(l.leave_type || "");
        const isSick = lTypeId === "sick" || lTypeName.includes("ลาป่วย") || lTypeName.includes("ป่วย");
        const isPersonal = lTypeId === "personal" || lTypeName.includes("ลากิจ");
        const isHsSyncedRow = String(l.id || "").startsWith("LV-HS-");

        const lsRaw = new Date(l.start_date).toISOString().slice(0, 10);
        const leRaw = new Date(l.end_date).toISOString().slice(0, 10);
        const ls = lsRaw < startStr ? startStr : lsRaw;
        const le = leRaw > endStr ? endStr : leRaw;
        const lDates = enumerateDatesBetween(ls, le);

        const isHalf = Number(l.days || 1) === 0.5 || (l.minutes > 0 && l.minutes < 360);
        for (const d of lDates) {
            if (!isHalf) allFullDayLeaveDates.add(d);
            else if (lTypeName.includes("ครึ่งเช้า") || !lTypeName.includes("บ่าย")) {
                morningHalfDayLeaveDates.add(d);
            }
        }

        if (isSick) {
            if (!isHsSyncedRow) localRawSickCount++;
            const alreadyInHs = lDates.some(d => hsSickDateSet.has(d));
            if (!alreadyInHs) {
                localOnlySickCount++;
                localOnlySickDates.push(...lDates);
            }
        } else if (isPersonal) {
            if (!isHsSyncedRow) localRawPersonalCount++;
            const alreadyInHs = lDates.some(d => hsPersonalDateSet.has(d));
            if (!alreadyInHs) {
                localOnlyPersonalCount++;
                localOnlyPersonalDates.push(...lDates);
            }
        }
    }

    const sickLeaveCount = hsSickEntries.length + localOnlySickCount;
    const personalLeaveCount = hsPersonalEntries.length + localOnlyPersonalCount;

    const sickLeaveDates = Array.from(new Set([...hsSickDateSet, ...localOnlySickDates])).sort();
    const personalLeaveDates = Array.from(new Set([...hsPersonalDateSet, ...localOnlyPersonalDates])).sort();

    // 4. Reconcile Lateness (HumanSoft daily_in_month + Local DB fallback for pre-HumanSoft/web-only dates)
    const hsLateDateSet = new Set<string>();
    const hsCoveredDates = new Set<string>(); // dates where HumanSoft has punch/holiday/leave data

    if (!empRecord?.is_checkin_exempt) {
        for (const payload of validHsPayloads) {
            const graceConfigMin = Number(payload?.master_config?.["01"]?.late?.minTime || 0);
            const dailyList: any[] = payload?.daily || [];

            for (const day of dailyList) {
                const wDate = String(day?.work_date || "");
                if (!wDate || wDate < startStr || wDate > effectiveLateEndStr) continue;

                const isHolidayOrOff =
                    String(day?.holiday_count || "0") === "1" ||
                    day?.calculate_result?.isHoliday === true ||
                    (day?.custom_day_type && day.custom_day_type !== "work_day") ||
                    String(day?.day_status || "").includes("วันหยุด") ||
                    holidayDateSet.has(wDate);

                if (isHolidayOrOff || allFullDayLeaveDates.has(wDate)) {
                    hsCoveredDates.add(wDate);
                    continue;
                }

                // Collect punch times on this work day from HumanSoft
                const punchMinutes: number[] = [];

                const timelineData: any[] = day?.calculate_result?.timeline?.data || [];
                for (const td of timelineData) {
                    const pm = parseHsTimeMinutes(td?.time);
                    if (pm !== null) punchMinutes.push(pm);
                }

                if (punchMinutes.length === 0 && day?.time_json) {
                    try {
                        const arr = JSON.parse(day.time_json);
                        if (Array.isArray(arr)) {
                            for (const ts of arr) {
                                const timePart = String(ts).split(" ")[1] || String(ts).split("T")[1];
                                const pm = parseHsTimeMinutes(timePart);
                                if (pm !== null) punchMinutes.push(pm);
                            }
                        }
                    } catch {
                        // ignore invalid time_json
                    }
                }

                if (punchMinutes.length === 0 && Array.isArray(day?.time)) {
                    for (const tObj of day.time) {
                        const dtStr = String(tObj?.attendance_datetime || "");
                        const timePart = dtStr.split(" ")[1] || dtStr.split("T")[1];
                        const pm = parseHsTimeMinutes(timePart);
                        if (pm !== null) punchMinutes.push(pm);
                    }
                }

                const hasCalculatedLate =
                    day?.custom_attendance?.is_late === true ||
                    (day?.late_sum_time && day.late_sum_time !== "00:00:00") ||
                    (day?.late_flag_lv && day.late_flag_lv !== "00");

                if (punchMinutes.length === 0 && !hasCalculatedLate) {
                    continue;
                }

                hsCoveredDates.add(wDate);

                if (hasCalculatedLate) {
                    hsLateDateSet.add(wDate);
                    continue;
                }

                punchMinutes.sort((a, b) => a - b);
                const earliestPunch = punchMinutes[0];

                // Shift start time in HumanSoft (e.g. "2026-11-06 08:00:00")
                const rawStartPart = String(day?.work_cycle_start_time || "").split(" ")[1] || "08:00:00";
                let shiftStartMin = parseHsTimeMinutes(rawStartPart) ?? 8 * 60;

                if (morningHalfDayLeaveDates.has(wDate)) {
                    const breakEndPart = String(day?.break_cycle_end_time || "").split(" ")[1] || "13:00:00";
                    shiftStartMin = Math.max(shiftStartMin, parseHsTimeMinutes(breakEndPart) ?? 13 * 60);
                }

                const limitGraceMin = parseHsTimeMinutes(day?.work_cycle_start_limit) ?? 0;
                const graceMin = Math.max(graceConfigMin, limitGraceMin);

                // Ignore lone afternoon/evening checkout scan (>= 13:00 when no morning half-day leave)
                const latestValidMorningCheckinCutoff = morningHalfDayLeaveDates.has(wDate)
                    ? 16 * 60 + 30
                    : 13 * 60;

                if (
                    earliestPunch < latestValidMorningCheckinCutoff &&
                    earliestPunch > shiftStartMin + graceMin
                ) {
                    hsLateDateSet.add(wDate);
                }
            }
        }
    }

    // Check Local DB checkins (deduplicated per date, adjusted for all approved leaves)
    const combinedApprovedLeavesForAdjust = [
        ...localLeavesRaw.map(l => ({
            emp_id: empCode,
            status: "approved",
            start_date: l.start_date,
            end_date: l.end_date,
            days: Number(l.days || 1),
            leave_type: l.leave_type || "",
        })),
        ...Array.from(hsLeavesByDocId.values()).map(hl => ({
            emp_id: empCode,
            status: "approved",
            start_date: new Date(`${hl.startDate}T00:00:00.000Z`),
            end_date: new Date(`${hl.endDate}T00:00:00.000Z`),
            days: hl.days,
            leave_type: hl.isMorningHalfDay ? `${hl.rawTypeName} (ครึ่งเช้า)` : hl.rawTypeName,
        })),
    ];

    const normalizedLocalCheckins = localCheckinsRaw.map(c => ({
        ...c,
        emp_id: empCode,
    }));
    const adjustedLocalCheckins = adjustCheckinsForLeaves(
        normalizedLocalCheckins,
        combinedApprovedLeavesForAdjust
    );

    const localRawLateDateSet = new Set<string>();
    const localOnlyLateDateSet = new Set<string>();

    if (!empRecord?.is_checkin_exempt) {
        for (const c of adjustedLocalCheckins) {
            if (c.late_status !== "late") continue;
            const dStr = new Date(c.date_key).toISOString().slice(0, 10);
            if (dStr < startStr || dStr > effectiveLateEndStr) continue;
            if (holidayDateSet.has(dStr) || allFullDayLeaveDates.has(dStr)) continue;

            localRawLateDateSet.add(dStr);

            // Only fall back to Local DB if HumanSoft had no punch/holiday/leave coverage on that date
            if (!hsCoveredDates.has(dStr)) {
                localOnlyLateDateSet.add(dStr);
            }
        }
    }

    const lateDates = Array.from(new Set([...hsLateDateSet, ...localOnlyLateDateSet])).sort();
    const latenessCount = lateDates.length;

    return {
        periodStart: startStr,
        periodEnd: endStr,
        latenessCount,
        sickLeaveCount,
        personalLeaveCount,
        latenessScore: calculateLatenessScore(latenessCount),
        sickLeaveScore: calculateSickLeaveScore(sickLeaveCount),
        personalLeaveScore: calculatePersonalLeaveScore(personalLeaveCount),
        humansoftConnected,
        hsLatenessCount: hsLateDateSet.size,
        localLatenessCount: localOnlyLateDateSet.size,
        lateDates,
        hsSickLeaveCount: hsSickEntries.length,
        localSickLeaveCount: localOnlySickCount,
        sickLeaveDates,
        hsPersonalLeaveCount: hsPersonalEntries.length,
        localPersonalLeaveCount: localOnlyPersonalCount,
        personalLeaveDates,
    };
}

function calculateLatenessScore(count: number): number {
    if (count === 0) return 5;
    if (count <= 2) return 4;
    if (count <= 5) return 3;
    if (count <= 10) return 2;
    return 1;
}

function calculateSickLeaveScore(count: number): number {
    if (count === 0) return 5;
    if (count === 1) return 4;
    if (count === 2) return 3;
    if (count <= 4) return 2;
    return 1;
}

function calculatePersonalLeaveScore(count: number): number {
    if (count === 0) return 5;
    if (count === 1) return 4;
    if (count === 2) return 3;
    if (count <= 4) return 2;
    return 1;
}

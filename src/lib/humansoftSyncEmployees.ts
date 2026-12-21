import { prisma } from "./prisma";
import { getAllApiKeys, getApiKey, humansoftFetch } from "./humansoft";
import { getTodayBangkokISO } from "../utils/time";

function getBaseUrl(): string {
    return process.env.HUMANSOFT_BASE_URL || "https://openapi.humansoft.co.th";
}

export interface HumanSoftEmployeeItem {
    employee_code: string;
    employee_name?: string;
    employee_last_name?: string;
    employee_title_name?: string;
    employee_nickname?: string;
    effective_dt?: string;
    begin_dt?: string | null;
    trial_range?: string | number | null;
    employee_type_code?: string;
    employee_type_group_code?: string;
    employee_type_name?: string;
    employee_type_group_name?: string;
    auth_first_code?: string | null;
    auth_first_name?: string | null;
    auth_first_last_name?: string | null;
    auth_first_nickname?: string | null;
    auth_second_code?: string | null;
    auth_second_name?: string | null;
    auth_second_last_name?: string | null;
    auth_second_nickname?: string | null;
    birth_dt?: string;
    mobilephone?: string;
    emailaddress?: string;
    id_no?: string;
    bank_name?: string;
    bank_account_code?: string;
    address?: string;
    signout_flag?: string; // 'N' = Active, 'Y' = Resigned
    department_name?: string;
    position_name?: string;
    branch_name?: string;
    company_code?: string;
    company_name?: string;
    employee_gender?: string; // 'M' | 'F'
    salary?: number | string;
    [key: string]: any;
}

export function isHumanSoftResigned(raw: HumanSoftEmployeeItem): boolean {
    const signout = String(raw.signout_flag || raw.sign_out_flag || "").trim().toUpperCase();
    if (signout === "Y" || signout === "1" || signout === "TRUE") return true;

    const statusStr = String(raw.employee_status || raw.work_status || raw.status || "").trim().toLowerCase();
    if (statusStr === "resigned" || statusStr === "inactive" || statusStr.includes("ลาออก") || statusStr.includes("พ้นสภาพ")) {
        return true;
    }

    const resignDateRaw =
        raw.signout_dt ||
        raw.resign_dt ||
        raw.resign_date ||
        raw.sign_out_dt ||
        raw.resignation_date ||
        raw.out_dt ||
        raw.sso_out_dt;
    if (resignDateRaw && typeof resignDateRaw === "string" && resignDateRaw.trim() !== "" && !resignDateRaw.startsWith("0000")) {
        const parsed = Date.parse(resignDateRaw);
        if (!isNaN(parsed)) return true;
    }
    return false;
}

export function extractHumanSoftResignDate(raw: HumanSoftEmployeeItem): Date | null {
    const resignDateRaw =
        raw.signout_dt ||
        raw.resign_dt ||
        raw.resign_date ||
        raw.sign_out_dt ||
        raw.resignation_date ||
        raw.out_dt ||
        raw.sso_out_dt;
    if (resignDateRaw && typeof resignDateRaw === "string" && resignDateRaw.trim() !== "" && !resignDateRaw.startsWith("0000")) {
        const parsed = Date.parse(resignDateRaw);
        if (!isNaN(parsed)) return new Date(parsed);
    }
    return null;
}

function parseYmdToUtcDate(rawVal: unknown): { date: Date; ymd: string } | null {
    if (!rawVal || typeof rawVal !== "string") return null;
    const trimmed = rawVal.trim();
    if (!trimmed || trimmed.startsWith("0000")) return null;
    const ymdPart = trimmed.split("T")[0].split(" ")[0];
    if (/^\d{4}-\d{2}-\d{2}$/.test(ymdPart)) {
        const dt = new Date(`${ymdPart}T00:00:00.000Z`);
        if (!isNaN(dt.getTime())) return { date: dt, ymd: ymdPart };
    }
    const parsed = Date.parse(trimmed);
    if (!isNaN(parsed)) {
        const dt = new Date(parsed);
        const ymd = dt.toISOString().split("T")[0];
        return { date: new Date(`${ymd}T00:00:00.000Z`), ymd };
    }
    return null;
}

export function isHumanSoftDailyOrIntern(raw: HumanSoftEmployeeItem, empIdParam?: string): boolean {
    const code = (empIdParam || raw.employee_code || "").trim().toUpperCase();
    if (code.startsWith("TGIT") || code.startsWith("TEIT") || code.startsWith("TPIT")) {
        return true;
    }
    const typeCode = String(raw.employee_type_code || "").trim();
    if (typeCode === "02") return true;

    const groupCode = String(raw.employee_type_group_code || "").trim().toUpperCase();
    if (groupCode === "ET0004") return true;

    const typeName = `${raw.employee_type_name || ""} ${raw.employee_type_group_name || ""}`;
    if (typeName.includes("รายวัน")) return true;

    const posName = String(raw.position_name || "");
    if (posName.includes("ฝึกงาน")) return true;

    return false;
}

/**
 * Extracts probation (`is_on_trial`, `probation_end_date`) and permanent (`begin_dt`) status from HumanSoft.
 * In HumanSoft:
 * - `effective_dt` = hire date (วันเริ่มงาน)
 * - `begin_dt` = permanent / passed-probation date (วันบรรจุ / วันผ่านทดลองงาน); null while still on probation
 * - `trial_range` = probation duration in days (e.g. "90" or "119")
 */
export function extractHumanSoftProbationInfo(
    raw: HumanSoftEmployeeItem,
    existing?: {
        is_on_trial?: boolean | null;
        probation_end_date?: Date | null;
        hire_date?: Date | null;
    } | null
): {
    isOnTrial: boolean;
    probationEndDate: Date | null;
    passProbationDate: Date | null;
    trialRangeDays: number | null;
} {
    const empId = String(raw.employee_code || "").trim().toUpperCase();
    const todayYmd = getTodayBangkokISO();

    const parsedBegin = parseYmdToUtcDate(
        raw.begin_dt ?? raw.pass_probation_dt ?? raw.permanent_dt ?? raw.probation_pass_dt
    );
    const parsedHire = parseYmdToUtcDate(raw.effective_dt);
    const effectiveHireDate = parsedHire?.date || existing?.hire_date || null;

    const rawTrialNum =
        raw.trial_range != null && String(raw.trial_range).trim() !== ""
            ? Number(raw.trial_range)
            : NaN;
    const trialRangeDays = !isNaN(rawTrialNum) ? rawTrialNum : 119;

    // 1. Resigned employees are never on trial
    if (isHumanSoftResigned(raw)) {
        return {
            isOnTrial: false,
            probationEndDate: null,
            passProbationDate: parsedBegin?.date || null,
            trialRangeDays,
        };
    }

    // 2. HumanSoft has `begin_dt` (permanent / passed-probation date) set
    if (parsedBegin) {
        if (parsedBegin.ymd <= todayYmd) {
            // Employee has officially passed probation in HumanSoft
            return {
                isOnTrial: false,
                probationEndDate: null,
                passProbationDate: parsedBegin.date,
                trialRangeDays,
            };
        }
        // Future permanent date scheduled -> still on probation until then
        const due =
            existing?.is_on_trial && existing?.probation_end_date
                ? existing.probation_end_date
                : parsedBegin.date;
        return {
            isOnTrial: true,
            probationEndDate: due,
            passProbationDate: null,
            trialRangeDays,
        };
    }

    // 3. `begin_dt` is null/empty -> check if daily worker / intern (no monthly probation)
    if (isHumanSoftDailyOrIntern(raw, empId)) {
        return {
            isOnTrial: false,
            probationEndDate: null,
            passProbationDate: null,
            trialRangeDays: null,
        };
    }

    if (trialRangeDays <= 0) {
        return {
            isOnTrial: false,
            probationEndDate: null,
            passProbationDate: null,
            trialRangeDays: 0,
        };
    }

    // Safety guard: if an older employee hired > 365 days ago already had `is_on_trial: false` in DB
    // and `begin_dt` was merely left blank in HumanSoft, do not flip them back to trial.
    if (existing && existing.is_on_trial === false && effectiveHireDate) {
        const todayUtc = new Date(`${todayYmd}T00:00:00.000Z`);
        const daysSinceHire = Math.floor(
            (todayUtc.getTime() - effectiveHireDate.getTime()) / 86400000
        );
        if (daysSinceHire > 365) {
            return {
                isOnTrial: false,
                probationEndDate: null,
                passProbationDate: null,
                trialRangeDays,
            };
        }
    }

    // Active monthly employee with no `begin_dt` yet -> currently on probation
    let probationEndDate: Date | null = null;
    if (existing?.is_on_trial && existing?.probation_end_date) {
        probationEndDate = existing.probation_end_date;
    } else if (effectiveHireDate) {
        probationEndDate = new Date(effectiveHireDate.getTime() + trialRangeDays * 86400000);
    }

    return {
        isOnTrial: true,
        probationEndDate,
        passProbationDate: null,
        trialRangeDays,
    };
}

/**
 * Company-wide GM / HR Admin leave-approver fallback codes in HumanSoft (`auth_second_code` / `auth_third_code`).
 * When `auth_second_code` is NOT one of these universal HR/GM codes, it represents a real 2nd-level department supervisor.
 */
const HR_GM_LEAVE_APPROVER_FALLBACKS = new Set(["TG00002", "TE00002", "TP00002", "TE67005"]);

export function extractHumanSoftSupervisorInfo(raw: HumanSoftEmployeeItem, empIdParam?: string): {
    hsSupervisorId: string | null;
    hsSupervisorName: string | null;
    hsSecondarySupervisorId: string | null;
} {
    const selfId = (empIdParam || raw.employee_code || "").trim().toUpperCase();
    const rawSup1 = raw.auth_first_code ? String(raw.auth_first_code).trim().toUpperCase() : "";
    const hsSupervisorId = rawSup1 && rawSup1 !== selfId ? rawSup1 : null;

    const sup1FullName = [raw.auth_first_name, raw.auth_first_last_name]
        .map((s) => (s ? String(s).trim() : ""))
        .filter(Boolean)
        .join(" ");
    const sup1Nick = raw.auth_first_nickname ? String(raw.auth_first_nickname).trim() : "";
    const hsSupervisorName = hsSupervisorId
        ? [sup1FullName, sup1Nick && sup1Nick !== "-" ? `(${sup1Nick})` : ""].filter(Boolean).join(" ") || hsSupervisorId
        : null;

    const rawSup2 = raw.auth_second_code ? String(raw.auth_second_code).trim().toUpperCase() : "";
    const hsSecondarySupervisorId =
        rawSup2 &&
        rawSup2 !== selfId &&
        rawSup2 !== hsSupervisorId &&
        !HR_GM_LEAVE_APPROVER_FALLBACKS.has(rawSup2)
            ? rawSup2
            : null;

    return {
        hsSupervisorId,
        hsSupervisorName,
        hsSecondarySupervisorId,
    };
}

/**
 * Fetch all employee lists from HumanSoft Open API across all configured company API keys in parallel.
 * Endpoint: GET /api/v1/open-apis/employee/get-employee-list
 */
export async function fetchHumanSoftAllEmployeesList(apiKeyParam?: string): Promise<{
    ok: boolean;
    employees?: HumanSoftEmployeeItem[];
    error?: string;
    errors?: string[];
}> {
    const keys = apiKeyParam
        ? [{ company: "CUSTOM", key: apiKeyParam }]
        : getAllApiKeys();

    if (keys.length === 0) {
        return { ok: false, error: "NO_HUMANSOFT_API_KEYS" };
    }

    const employeeMap = new Map<string, HumanSoftEmployeeItem>();
    const errors: string[] = [];

    const companyResults = await Promise.all(
        keys.map(async (keyConfig) => {
            const companyItems: HumanSoftEmployeeItem[] = [];
            let companyError: string | null = null;
            try {
                const pageSize = 100;
                let page = 1;
                let totalRecords = 0;

                while (true) {
                    const url = `${getBaseUrl()}/api/v1/open-apis/employee/get-employee-list?_PAGE=${page}&_NUMBER_PER_PAGE=${pageSize}`;
                    const res = await humansoftFetch(url, {
                        method: "GET",
                        headers: {
                            "Ocp-Apim-Subscription-Key": keyConfig.key,
                            "Content-Type": "application/json"
                        },
                        timeoutMs: 20000
                    });

                    const data = await res.json().catch(() => null);
                    if (!res.ok || (data && data.code !== 200)) {
                        companyError = `[${keyConfig.company}] ${data?.errors || data?.message || "HTTP_" + res.status}`;
                        break;
                    }

                    const payload: HumanSoftEmployeeItem[] = Array.isArray(data.payload)
                        ? data.payload
                        : Array.isArray(data.data)
                            ? data.data
                            : [];

                    for (const emp of payload) {
                        if (!emp.employee_code) continue;
                        companyItems.push({
                            ...emp,
                            employee_code: emp.employee_code.trim().toUpperCase(),
                            _sourceCompany: keyConfig.company
                        });
                    }

                    totalRecords = data._PAGINATION?._TOTAL_RECORDS ?? payload.length;
                    if (payload.length === 0 || page * pageSize >= totalRecords) {
                        break;
                    }
                    page++;
                    if (page > 30) break; // safety guard
                }
            } catch (err: any) {
                companyError = `[${keyConfig.company}] ${err.message}`;
            }
            return { companyItems, companyError };
        })
    );

    for (const { companyItems, companyError } of companyResults) {
        if (companyError) errors.push(companyError);
        for (const emp of companyItems) {
            const code = emp.employee_code;
            const existingInMap = employeeMap.get(code);
            const empIsResigned = isHumanSoftResigned(emp);
            if (!existingInMap || (isHumanSoftResigned(existingInMap) && !empIsResigned)) {
                employeeMap.set(code, {
                    ...emp,
                    signout_flag: empIsResigned ? "Y" : (emp.signout_flag || "N"),
                });
            }
        }
    }

    return {
        ok: true,
        employees: Array.from(employeeMap.values()),
        errors: errors.length > 0 ? errors : undefined
    };
}

/**
 * Fetch detailed single employee data from HumanSoft (including salary / constants)
 * Endpoint: GET /api/v1/open-apis/employee/get-employee-data?type=all&employee_code=...
 */
export async function fetchHumanSoftEmployeeDetail(empCode: string, apiKeyParam?: string) {
    const apiKey = apiKeyParam || getApiKey(empCode);
    if (!apiKey) return { ok: false, error: "NO_API_KEY" };

    try {
        const url = `${getBaseUrl()}/api/v1/open-apis/employee/get-employee-data?type=all&employee_code=${encodeURIComponent(empCode)}`;
        const res = await humansoftFetch(url, {
            headers: {
                "Ocp-Apim-Subscription-Key": apiKey
            },
            timeoutMs: 15000
        });

        if (!res.ok) {
            return { ok: false, status: res.status, error: "HTTP_ERROR" };
        }

        const data = await res.json().catch(() => null);
        return { ok: true, payload: data?.payload };
    } catch (err: any) {
        return { ok: false, error: err.message };
    }
}

/**
 * Maps raw HumanSoft employee data and upserts into local `employees` table.
 * Resolves or creates matching departments, job_positions, branches, and companies.
 */
// Keyword mappings for identifying regional branches from position/department text
export const BRANCH_KEYWORD_MAP: Array<{ keywords: string[]; branchNameMatch?: string }> = [
    { keywords: ["กาญจนบุรี"], branchNameMatch: "กาญจนบุรี" },
    { keywords: ["ร้อยเอ็ด"], branchNameMatch: "ร้อยเอ็ด" },
    { keywords: ["ขอนแก่น"], branchNameMatch: "ขอนแก่น" },
    { keywords: ["พิษณุโลก"], branchNameMatch: "พิษณุโลก" },
    { keywords: ["พังโคน", "สกลนคร"], branchNameMatch: "สกลนคร" },
    { keywords: ["สุราษฎร์ธานี", "สุราษฎร์"], branchNameMatch: "สุราษฎร์ธานี" },
    { keywords: ["อุดรธานี", "อุดร"], branchNameMatch: "อุดรธานี" },
    { keywords: ["อุบลราชธานี", "อุบล"], branchNameMatch: "อุบลราชธานี" },
    { keywords: ["นครศรีธรรมราช"], branchNameMatch: "นครศรีธรรมราช" },
    { keywords: ["สมุทรสาคร"], branchNameMatch: "สมุทรสาคร" },
    { keywords: ["สุรินทร์"], branchNameMatch: "สุรินทร์" },
    { keywords: ["เชียงใหม่"], branchNameMatch: "เชียงใหม่" },
    { keywords: ["โกดัง 62", "โกดังซอย 62", "โกดังซอย62", "ซอย 62", "ซอย62", "warehouse 62"], branchNameMatch: "Warehouse" },
];

async function loadTopCheckinBranchesMap(): Promise<Map<string, string>> {
    const map = new Map<string, string>();
    try {
        const rows: Array<{ emp_id: string; branch_name: string; c: number }> = await prisma.$queryRaw`
            SELECT UPPER(TRIM(emp_id)) as emp_id, branch_name, COUNT(*)::int as c
            FROM checkins
            WHERE branch_name IS NOT NULL
              AND branch_name NOT IN ('นอกสถานที่', 'HumanSoft', 'สำนักงานใหญ่', 'บริษัท เทอรา กรุ้ป จำกัด', 'บริษัท เทอรา อิเล็กทริค จำกัด', 'บริษัท เทอรา พาวเวอร์ จำกัด')
            GROUP BY UPPER(TRIM(emp_id)), branch_name
            HAVING COUNT(*) >= 10
            ORDER BY UPPER(TRIM(emp_id)), c DESC
        `;
        for (const r of rows) {
            if (r.emp_id && !map.has(r.emp_id)) {
                map.set(r.emp_id, r.branch_name);
            }
        }
    } catch {
        // Ignore checkin fallback errors
    }
    return map;
}

/**
 * HumanSoft's `get-employee-list` omits resigned employees once their final payroll `out_dt` passes.
 * For any local DB employee still marked `is_active: true` that is missing from `get-employee-list`,
 * probe `get-employee-data?type=all&employee_code=...` so resigned employees are accurately detected
 * while web-only test/system accounts (which return 400 in HumanSoft) remain untouched.
 */
async function probeMissingActiveEmployees(codes: string[]): Promise<HumanSoftEmployeeItem[]> {
    if (codes.length === 0) return [];
    const found: HumanSoftEmployeeItem[] = [];
    const concurrency = 6;

    for (let i = 0; i < codes.length; i += concurrency) {
        const batch = codes.slice(i, i + concurrency);
        const batchRes = await Promise.all(
            batch.map(async (code) => {
                const detail = await fetchHumanSoftEmployeeDetail(code);
                const basic = detail.ok ? detail.payload?.basic : null;
                if (basic && basic.employee_code) {
                    const normalizedCode = String(basic.employee_code).trim().toUpperCase();
                    const resigned = isHumanSoftResigned(basic);
                    return {
                        ...basic,
                        employee_code: normalizedCode,
                        signout_flag: resigned ? "Y" : (basic.signout_flag || "N"),
                        _fromDetailProbe: true,
                    } as HumanSoftEmployeeItem;
                }
                return null;
            })
        );
        for (const item of batchRes) {
            if (item) found.push(item);
        }
    }

    return found;
}

/**
 * Intelligently resolves an employee's branch.
 * Priority:
 * 1. Keywords in position_name, department_name, division_name, section_name
 * 2. Check-in history (top non-HQ branch if >= 10 checkins)
 * 3. Specific branch from raw.branch_name (excluding generic "สำนักงานใหญ่")
 * 4. Existing regional branch in database (preserve manual assignments)
 * 5. Fallback to "BKK-HQ" (สำนักงานใหญ่)
 */
export async function resolveBranchForEmployee(
    raw: {
        employee_code?: string;
        position_name?: string | null;
        department_name?: string | null;
        division_name?: string | null;
        section_name?: string | null;
        branch_name?: string | null;
    },
    existingBranchId?: string | null,
    allBranchesCache?: Array<{ id: string; name: string }>,
    topCheckinBranchesMap?: Map<string, string>
): Promise<{ branchId: string; branchName: string }> {
    const branches = allBranchesCache || await prisma.branches.findMany({ select: { id: true, name: true } });
    const hqBranch = branches.find(b => b.name.includes("สำนักงานใหญ่") || b.id === "BKK-HQ") || { id: "BKK-HQ", name: "สำนักงานใหญ่" };

    const combinedText = [
        raw.position_name,
        raw.department_name,
        raw.division_name,
        raw.section_name
    ].filter(Boolean).join(" ").toLowerCase();

    // 1. Check known keywords from position / department against regional branches
    for (const item of BRANCH_KEYWORD_MAP) {
        for (const kw of item.keywords) {
            if (combinedText.includes(kw.toLowerCase())) {
                const matchedBranch = branches.find(b =>
                    item.branchNameMatch ? b.name.toLowerCase().includes(item.branchNameMatch.toLowerCase()) : false
                );
                if (matchedBranch) {
                    return { branchId: matchedBranch.id, branchName: matchedBranch.name };
                }
            }
        }
    }

    // Dynamic check against any other branch in DB (except HQ)
    for (const b of branches) {
        if (b.id === hqBranch.id || b.name.includes("สำนักงานใหญ่")) continue;
        if (combinedText.includes(b.name.toLowerCase())) {
            return { branchId: b.id, branchName: b.name };
        }
    }

    // 2. Check checkin history if employee has previous checkins
    const empCode = raw.employee_code?.trim().toUpperCase();
    if (empCode) {
        let topBranchName: string | undefined;
        if (topCheckinBranchesMap) {
            topBranchName = topCheckinBranchesMap.get(empCode);
        } else {
            try {
                const checkins: any[] = await prisma.$queryRaw`
                    SELECT branch_name, COUNT(*)::int as c 
                    FROM checkins 
                    WHERE emp_id = ${empCode} 
                      AND branch_name IS NOT NULL 
                      AND branch_name NOT IN ('นอกสถานที่', 'HumanSoft', 'สำนักงานใหญ่', 'บริษัท เทอรา กรุ้ป จำกัด', 'บริษัท เทอรา อิเล็กทริค จำกัด', 'บริษัท เทอรา พาวเวอร์ จำกัด')
                    GROUP BY branch_name 
                    ORDER BY c DESC 
                    LIMIT 1
                `;
                if (checkins.length > 0 && checkins[0].c >= 10) {
                    topBranchName = checkins[0].branch_name;
                }
            } catch {
                // Ignore DB checkin query errors in fallback
            }
        }

        if (topBranchName) {
            const bName = topBranchName.toLowerCase();
            for (const item of BRANCH_KEYWORD_MAP) {
                for (const kw of item.keywords) {
                    if (bName.includes(kw.toLowerCase())) {
                        const matched = branches.find(b =>
                            item.branchNameMatch ? b.name.toLowerCase().includes(item.branchNameMatch.toLowerCase()) : false
                        );
                        if (matched) return { branchId: matched.id, branchName: matched.name };
                    }
                }
            }
            const dynamicMatch = branches.find(b => b.id !== hqBranch.id && bName.includes(b.name.toLowerCase()));
            if (dynamicMatch) return { branchId: dynamicMatch.id, branchName: dynamicMatch.name };
        }
    }

    // 3. Raw branch_name if it specifically mentions a regional branch (not generic "สำนักงานใหญ่")
    const rawBranch = (raw.branch_name || "").toLowerCase();
    if (rawBranch && !rawBranch.includes("สำนักงานใหญ่")) {
        for (const item of BRANCH_KEYWORD_MAP) {
            for (const kw of item.keywords) {
                if (rawBranch.includes(kw.toLowerCase())) {
                    const matched = branches.find(b =>
                        item.branchNameMatch ? b.name.toLowerCase().includes(item.branchNameMatch.toLowerCase()) : false
                    );
                    if (matched) return { branchId: matched.id, branchName: matched.name };
                }
            }
        }
    }

    // 4. Preserve existing regional branch in database if not HQ
    if (existingBranchId && existingBranchId !== hqBranch.id) {
        const existingB = branches.find(b => b.id === existingBranchId);
        return { branchId: existingBranchId, branchName: existingB?.name || existingBranchId };
    }

    // 5. Default fallback to HQ
    return { branchId: hqBranch.id, branchName: hqBranch.name };
}

/**
 * Maps raw HumanSoft employee data and upserts into local `employees` table.
 * Resolves or creates matching departments, job_positions, branches, and companies.
 */
export async function upsertEmployeeFromHumanSoft(
    raw: HumanSoftEmployeeItem,
    caches?: {
        allBranches?: Array<{ id: string; name: string }>;
        topCheckinBranchesMap?: Map<string, string>;
        deptMap?: Map<string, number>;
        posMap?: Map<string, number>;
        validEmpIds?: Set<string>;
        activeEmpIds?: Set<string>;
    },
    options?: {
        overwriteSupervisor?: boolean;
    }
) {
    if (!raw.employee_code) {
        throw new Error("EMPLOYEE_CODE_MISSING");
    }

    const empId = raw.employee_code.trim().toUpperCase();
    const prefix = empId.slice(0, 2).toUpperCase();

    // Map company_id based on company prefix (TG -> 2, TE -> 3, TP -> 4) or fallback to 2
    let companyId = 2;
    if (prefix === "TE") companyId = 3;
    else if (prefix === "TP") companyId = 4;
    else if (prefix === "TG") companyId = 2;

    // Resolve Department
    let departmentId: number | null = null;
    const rawDeptName = raw.department_name?.trim();
    if (rawDeptName) {
        const deptKey = rawDeptName.toLowerCase();
        const cachedDeptId = caches?.deptMap?.get(deptKey);
        if (cachedDeptId !== undefined) {
            departmentId = cachedDeptId;
        } else {
            const foundDept = await prisma.departments.findFirst({
                where: { name: { equals: rawDeptName, mode: "insensitive" } },
                select: { id: true }
            });
            if (foundDept) {
                departmentId = foundDept.id;
            } else {
                const newDept = await prisma.departments.create({
                    data: { name: rawDeptName },
                    select: { id: true }
                });
                departmentId = newDept.id;
            }
            caches?.deptMap?.set(deptKey, departmentId);
        }
    }

    // Resolve Job Position
    let jobPositionId: number | null = null;
    const rawPosTitle = raw.position_name?.trim();
    if (rawPosTitle) {
        const posKey = rawPosTitle.toLowerCase();
        const cachedPosId = caches?.posMap?.get(posKey);
        if (cachedPosId !== undefined) {
            jobPositionId = cachedPosId;
        } else {
            const foundPos = await prisma.job_positions.findFirst({
                where: { title: { equals: rawPosTitle, mode: "insensitive" } },
                select: { id: true }
            });
            if (foundPos) {
                jobPositionId = foundPos.id;
            } else {
                const newPos = await prisma.job_positions.create({
                    data: {
                        title: rawPosTitle,
                        department_id: departmentId,
                        is_ot_eligible: true
                    },
                    select: { id: true }
                });
                jobPositionId = newPos.id;
            }
            caches?.posMap?.set(posKey, jobPositionId);
        }
    }

    // Check if employee already exists in DB
    const existing = await prisma.employees.findUnique({
        where: { emp_id: empId },
        select: {
            emp_id: true,
            pin_hash: true,
            line_user_id: true,
            is_active: true,
            branch_id: true,
            resignation_date: true,
            is_on_trial: true,
            probation_end_date: true,
            hire_date: true,
            salary_type: true,
            supervisor_id: true,
            secondary_supervisor_id: true,
        }
    });

    // Resolve Branch (Intelligent resolution across position title, checkin history, etc.)
    const branchInfo = await resolveBranchForEmployee(
        raw,
        existing?.branch_id,
        caches?.allBranches,
        caches?.topCheckinBranchesMap
    );
    const branchId = branchInfo.branchId;

    // Compose Full Name and Titles
    const titlePrefix = raw.employee_title_name?.trim() || null;
    const firstName = raw.employee_name?.trim() || "";
    const lastName = raw.employee_last_name?.trim() || "";
    const rawNick = raw.employee_nickname?.trim() || "";
    const nickname = rawNick && rawNick !== "-" ? rawNick : null;

    let fullName = [titlePrefix, firstName, lastName].filter(Boolean).join(" ").trim();
    if (!fullName) {
        fullName = raw.name || empId;
    }

    // Gender
    let gender: "M" | "F" | null = null;
    const rawGender = (raw.employee_gender || "").toUpperCase();
    if (rawGender === "M" || rawGender === "1" || rawGender === "ชาย") gender = "M";
    else if (rawGender === "F" || rawGender === "2" || rawGender === "หญิง") gender = "F";
    else if (titlePrefix?.includes("นาย")) gender = "M";
    else if (titlePrefix?.includes("นาง") || titlePrefix?.includes("นางสาว")) gender = "F";

    // Dates
    const hireDate = raw.effective_dt && !isNaN(Date.parse(raw.effective_dt))
        ? new Date(raw.effective_dt)
        : undefined;

    const birthDate = raw.birth_dt && !isNaN(Date.parse(raw.birth_dt))
        ? new Date(raw.birth_dt)
        : undefined;

    // Active Status: check resignation flags/dates
    const isResigned = isHumanSoftResigned(raw);
    const isActive = !isResigned;
    const extractedResignDate = extractHumanSoftResignDate(raw);
    const resignationDate = !isActive
        ? (extractedResignDate || existing?.resignation_date || new Date())
        : null;

    // Probation Status (`begin_dt` & `trial_range` from HumanSoft)
    const probationInfo = extractHumanSoftProbationInfo(raw, existing);
    const detectedSalaryType = isHumanSoftDailyOrIntern(raw, empId) ? "daily" : "monthly";

    // Supervisor Resolution (`auth_first_code` & `auth_second_code` from HumanSoft)
    const supInfo = extractHumanSoftSupervisorInfo(raw, empId);
    const isSupIdInDb = async (candidateId: string | null): Promise<boolean> => {
        if (!candidateId) return false;
        if (caches?.validEmpIds) return caches.validEmpIds.has(candidateId);
        const found = await prisma.employees.findUnique({ where: { emp_id: candidateId }, select: { emp_id: true } });
        return Boolean(found);
    };
    const isSupIdActiveInDb = async (candidateId: string | null): Promise<boolean> => {
        if (!candidateId) return false;
        if (caches?.activeEmpIds) return caches.activeEmpIds.has(candidateId);
        const found = await prisma.employees.findUnique({ where: { emp_id: candidateId }, select: { is_active: true } });
        return Boolean(found?.is_active);
    };

    const hsSup1Valid = await isSupIdInDb(supInfo.hsSupervisorId);
    const hsSup2Valid = await isSupIdInDb(supInfo.hsSecondarySupervisorId);
    const validHsSup1 = hsSup1Valid ? supInfo.hsSupervisorId : null;
    const validHsSup2 = hsSup2Valid ? supInfo.hsSecondarySupervisorId : null;

    const currentSup1 = existing?.supervisor_id ? existing.supervisor_id.trim().toUpperCase() : null;
    const currentSup2 = existing?.secondary_supervisor_id ? existing.secondary_supervisor_id.trim().toUpperCase() : null;
    const currentSup1Active = await isSupIdActiveInDb(currentSup1);
    const currentSup2Active = await isSupIdActiveInDb(currentSup2);

    const shouldAssignSup1 = Boolean(
        validHsSup1 &&
        (!existing || !currentSup1 || !currentSup1Active || options?.overwriteSupervisor)
    );
    const resolvedSup1 = shouldAssignSup1 ? validHsSup1 : currentSup1;

    const shouldAssignSup2 = Boolean(
        validHsSup2 &&
        validHsSup2 !== resolvedSup1 &&
        (!existing || (!currentSup1 && !currentSup2) || (currentSup2 && !currentSup2Active) || options?.overwriteSupervisor)
    );

    // Base salary (if available in raw or detail)
    const baseSalary = raw.salary != null && !isNaN(Number(raw.salary)) && Number(raw.salary) > 0
        ? Number(raw.salary)
        : undefined;

    if (existing) {
        const wasOnTrialBefore = Boolean(existing.is_on_trial);
        const probationChanged = wasOnTrialBefore !== probationInfo.isOnTrial;
        const passedProbationUpdated = Boolean(isActive && wasOnTrialBefore && !probationInfo.isOnTrial);
        const supervisorChanged = Boolean(
            (shouldAssignSup1 && validHsSup1 !== currentSup1) ||
            (shouldAssignSup2 && validHsSup2 !== currentSup2)
        );

        // Update existing employee without overriding credentials
        const updated = await prisma.employees.update({
            where: { emp_id: empId },
            data: {
                name: fullName,
                title_prefix: titlePrefix,
                first_name: firstName || undefined,
                last_name: lastName || undefined,
                nickname: nickname || undefined,
                gender: gender || undefined,
                branch_id: branchId,
                company_id: companyId,
                department_id: departmentId !== null ? departmentId : undefined,
                job_position_id: jobPositionId !== null ? jobPositionId : undefined,
                hire_date: hireDate,
                birth_date: birthDate,
                phone_number: raw.mobilephone?.trim() || undefined,
                email: raw.emailaddress?.trim() || undefined,
                national_id_card: raw.id_no?.trim() || undefined,
                bank_name: raw.bank_name?.trim() || undefined,
                bank_account_no: raw.bank_account_code?.trim() || undefined,
                address: raw.address?.trim() || undefined,
                is_active: isActive,
                resignation_date: resignationDate,
                is_on_trial: probationInfo.isOnTrial,
                probation_end_date: probationInfo.probationEndDate,
                ...(shouldAssignSup1 ? { supervisor_id: validHsSup1 } : {}),
                ...(shouldAssignSup2 ? { secondary_supervisor_id: validHsSup2 } : {}),
                base_salary: baseSalary !== undefined ? baseSalary : undefined,
            }
        });
        return {
            action: "updated" as const,
            employee: updated,
            markedResigned: !isActive,
            wasActiveBefore: Boolean(existing.is_active),
            probationChanged,
            passedProbationUpdated,
            supervisorChanged,
            deferredSupervisorId: !hsSup1Valid && supInfo.hsSupervisorId ? supInfo.hsSupervisorId : null,
            deferredSecondarySupervisorId: !hsSup2Valid && supInfo.hsSecondarySupervisorId ? supInfo.hsSecondarySupervisorId : null,
        };
    } else {
        // Create brand new employee
        const created = await prisma.employees.create({
            data: {
                emp_id: empId,
                name: fullName,
                title_prefix: titlePrefix,
                first_name: firstName,
                last_name: lastName,
                nickname: nickname,
                gender: gender || "M",
                branch_id: branchId,
                company_id: companyId,
                department_id: departmentId,
                job_position_id: jobPositionId,
                hire_date: hireDate,
                birth_date: birthDate,
                phone_number: raw.mobilephone?.trim() || null,
                email: raw.emailaddress?.trim() || null,
                national_id_card: raw.id_no?.trim() || null,
                bank_name: raw.bank_name?.trim() || null,
                bank_account_no: raw.bank_account_code?.trim() || null,
                address: raw.address?.trim() || null,
                is_active: isActive,
                resignation_date: resignationDate,
                is_on_trial: probationInfo.isOnTrial,
                probation_end_date: probationInfo.probationEndDate,
                supervisor_id: validHsSup1,
                secondary_supervisor_id: validHsSup2 && validHsSup2 !== validHsSup1 ? validHsSup2 : null,
                base_salary: baseSalary !== undefined ? baseSalary : null,
                is_onboarding_complete: false,
                is_checkin_exempt: false,
                salary_type: detectedSalaryType
            }
        });
        caches?.validEmpIds?.add(empId);
        if (isActive) caches?.activeEmpIds?.add(empId);

        return {
            action: "created" as const,
            employee: created,
            markedResigned: !isActive,
            wasActiveBefore: false,
            probationChanged: probationInfo.isOnTrial,
            passedProbationUpdated: false,
            supervisorChanged: Boolean(validHsSup1 || validHsSup2),
            deferredSupervisorId: !hsSup1Valid && supInfo.hsSupervisorId ? supInfo.hsSupervisorId : null,
            deferredSecondarySupervisorId: !hsSup2Valid && supInfo.hsSecondarySupervisorId ? supInfo.hsSecondarySupervisorId : null,
        };
    }
}

export interface SyncResult {
    ok: boolean;
    totalHumanSoft: number;
    selectedCount?: number;
    newCount: number;
    existingCount: number;
    resignedCount?: number;
    newlyResignedCount?: number;
    resignedUpdatedCount?: number;
    onTrialCount?: number;
    newlyPassedProbationCount?: number;
    newlyOnTrialCount?: number;
    probationChangedCount?: number;
    probationUpdatedCount?: number;
    passedProbationUpdatedCount?: number;
    missingSupervisorCount?: number;
    diffSupervisorCount?: number;
    supervisorUpdatedCount?: number;
    createdCount: number;
    updatedCount: number;
    skippedCount: number;
    errors?: string[];
    previewItems?: {
        emp_id: string;
        name: string;
        department: string;
        position: string;
        company: string;
        branch_id?: string;
        branch_name?: string;
        is_new: boolean;
        is_active: boolean;
        db_is_active?: boolean;
        is_status_changed_to_resigned?: boolean;
        resignation_date?: string | null;
        is_on_trial?: boolean;
        db_is_on_trial?: boolean;
        probation_end_date?: string | null;
        pass_probation_date?: string | null;
        is_status_changed_to_passed_probation?: boolean;
        is_status_changed_to_on_trial?: boolean;
        is_probation_status_changed?: boolean;
        hs_supervisor_id?: string | null;
        hs_supervisor_name?: string | null;
        db_supervisor_id?: string | null;
        db_supervisor_name?: string | null;
        is_missing_supervisor?: boolean;
        is_supervisor_different?: boolean;
    }[];
}

/**
 * Synchronize all employees from HumanSoft into our database.
 * If `dryRun: true`, it will preview the differences without writing to DB.
 * If `selectedEmpIds` is provided, only those employees will be synchronized.
 */
export async function syncAllHumanSoftEmployees(
    options: { dryRun?: boolean; selectedEmpIds?: string[]; overwriteSupervisor?: boolean } = {}
): Promise<SyncResult> {
    const listRes = await fetchHumanSoftAllEmployeesList();
    if (!listRes.ok || !listRes.employees) {
        return {
            ok: false,
            totalHumanSoft: 0,
            newCount: 0,
            existingCount: 0,
            resignedCount: 0,
            newlyResignedCount: 0,
            resignedUpdatedCount: 0,
            createdCount: 0,
            updatedCount: 0,
            skippedCount: 0,
            errors: listRes.errors || [listRes.error || "FETCH_FAILED"]
        };
    }

    const hsMap = new Map<string, HumanSoftEmployeeItem>();
    for (const hs of listRes.employees) {
        hsMap.set(hs.employee_code.trim().toUpperCase(), hs);
    }

    // Load existing employees, branches, and bulk top checkin branches in just 3 queries total
    const [existingEmployees, allBranches, topCheckinBranchesMap] = await Promise.all([
        prisma.employees.findMany({
            select: {
                emp_id: true,
                name: true,
                nickname: true,
                is_active: true,
                branch_id: true,
                resignation_date: true,
                is_on_trial: true,
                probation_end_date: true,
                hire_date: true,
                supervisor_id: true,
                secondary_supervisor_id: true,
            }
        }),
        prisma.branches.findMany({
            select: { id: true, name: true }
        }),
        loadTopCheckinBranchesMap()
    ]);

    const existingMap = new Map(existingEmployees.map(e => [e.emp_id.trim().toUpperCase(), e]));
    const validEmpIds = new Set(existingEmployees.map(e => e.emp_id.trim().toUpperCase()));
    const activeEmpIds = new Set(
        existingEmployees.filter(e => e.is_active).map(e => e.emp_id.trim().toUpperCase())
    );

    // Probe active DB employees omitted from `get-employee-list` (e.g. resigned employees whose final payroll `out_dt` passed)
    const selectedSet = options.selectedEmpIds && options.selectedEmpIds.length > 0
        ? new Set(options.selectedEmpIds.map(id => id.trim().toUpperCase()))
        : null;

    const codesToProbe = options.dryRun
        ? existingEmployees
            .filter(e => e.is_active && !hsMap.has(e.emp_id.trim().toUpperCase()))
            .map(e => e.emp_id.trim().toUpperCase())
        : selectedSet
            ? Array.from(selectedSet).filter(code => !hsMap.has(code))
            : existingEmployees
                .filter(e => e.is_active && !hsMap.has(e.emp_id.trim().toUpperCase()))
                .map(e => e.emp_id.trim().toUpperCase());

    if (codesToProbe.length > 0) {
        const recovered = await probeMissingActiveEmployees(codesToProbe);
        for (const item of recovered) {
            hsMap.set(item.employee_code, item);
        }
    }

    const hsEmployees = Array.from(hsMap.values());

    if (options.dryRun) {
        const previewItems = await Promise.all(hsEmployees.map(async hs => {
            const code = hs.employee_code.trim().toUpperCase();
            const existingEmp = existingMap.get(code);
            const name = [hs.employee_title_name, hs.employee_name, hs.employee_last_name].filter(Boolean).join(" ") || code;
            const branchInfo = await resolveBranchForEmployee(hs, existingEmp?.branch_id, allBranches, topCheckinBranchesMap);
            const hsIsActive = !isHumanSoftResigned(hs);
            const resignDt = extractHumanSoftResignDate(hs);
            const isStatusChangedToResigned = Boolean(existingEmp && existingEmp.is_active && !hsIsActive);

            const probationInfo = extractHumanSoftProbationInfo(hs, existingEmp);
            const isStatusChangedToPassedProbation = Boolean(
                existingEmp && existingEmp.is_active && hsIsActive && existingEmp.is_on_trial && !probationInfo.isOnTrial
            );
            const isStatusChangedToOnTrial = Boolean(
                existingEmp && existingEmp.is_active && hsIsActive && !existingEmp.is_on_trial && probationInfo.isOnTrial
            );
            const isProbationStatusChanged = isStatusChangedToPassedProbation || isStatusChangedToOnTrial;

            const supInfo = extractHumanSoftSupervisorInfo(hs, code);
            const dbSupId = existingEmp?.supervisor_id ? existingEmp.supervisor_id.trim().toUpperCase() : null;
            const dbSupObj = dbSupId ? existingMap.get(dbSupId) : null;
            const dbSupName = dbSupObj
                ? `${dbSupObj.name}${dbSupObj.nickname && !dbSupObj.name.includes(`(${dbSupObj.nickname})`) ? ` (${dbSupObj.nickname})` : ""}`
                : dbSupId;
            const hsSupDbObj = supInfo.hsSupervisorId ? existingMap.get(supInfo.hsSupervisorId) : null;
            const hsSupDisplayName = hsSupDbObj
                ? `${hsSupDbObj.name}${hsSupDbObj.nickname && !hsSupDbObj.name.includes(`(${hsSupDbObj.nickname})`) ? ` (${hsSupDbObj.nickname})` : ""}`
                : supInfo.hsSupervisorName;

            const isMissingSupervisor = Boolean(
                hsIsActive &&
                supInfo.hsSupervisorId &&
                (validEmpIds.has(supInfo.hsSupervisorId) || hsMap.has(supInfo.hsSupervisorId)) &&
                (!existingEmp || !dbSupId || !activeEmpIds.has(dbSupId))
            );
            const isSupervisorDifferent = Boolean(
                hsIsActive &&
                supInfo.hsSupervisorId &&
                (validEmpIds.has(supInfo.hsSupervisorId) || hsMap.has(supInfo.hsSupervisorId)) &&
                existingEmp &&
                dbSupId &&
                activeEmpIds.has(dbSupId) &&
                dbSupId !== supInfo.hsSupervisorId
            );

            return {
                emp_id: code,
                name,
                department: hs.department_name || "-",
                position: hs.position_name || "-",
                company: hs.company_name || hs.employee_code.slice(0, 2),
                branch_id: branchInfo.branchId,
                branch_name: branchInfo.branchName,
                is_new: !existingEmp,
                is_active: hsIsActive,
                db_is_active: existingEmp ? existingEmp.is_active : undefined,
                is_status_changed_to_resigned: isStatusChangedToResigned,
                resignation_date: resignDt ? resignDt.toISOString().split("T")[0] : (existingEmp?.resignation_date ? existingEmp.resignation_date.toISOString().split("T")[0] : null),
                is_on_trial: probationInfo.isOnTrial,
                db_is_on_trial: existingEmp ? existingEmp.is_on_trial : undefined,
                probation_end_date: probationInfo.probationEndDate ? probationInfo.probationEndDate.toISOString().split("T")[0] : null,
                pass_probation_date: probationInfo.passProbationDate ? probationInfo.passProbationDate.toISOString().split("T")[0] : null,
                is_status_changed_to_passed_probation: isStatusChangedToPassedProbation,
                is_status_changed_to_on_trial: isStatusChangedToOnTrial,
                is_probation_status_changed: isProbationStatusChanged,
                hs_supervisor_id: supInfo.hsSupervisorId,
                hs_supervisor_name: hsSupDisplayName,
                db_supervisor_id: dbSupId,
                db_supervisor_name: dbSupName,
                is_missing_supervisor: isMissingSupervisor,
                is_supervisor_different: isSupervisorDifferent,
            };
        }));

        // Put actionable rows (passed probation, newly on trial, missing supervisor, newly resigned, brand-new) first
        previewItems.sort((a, b) => {
            const rank = (item: typeof previewItems[number]) => {
                if (item.is_status_changed_to_passed_probation) return 0;
                if (item.is_status_changed_to_on_trial) return 1;
                if (item.is_missing_supervisor && !item.is_new) return 2;
                if (item.is_status_changed_to_resigned) return 3;
                if (item.is_new) return 4;
                if (item.is_active && item.is_on_trial) return 5;
                if (!item.is_active) return 6;
                return 7;
            };
            const rDiff = rank(a) - rank(b);
            if (rDiff !== 0) return rDiff;
            return a.emp_id.localeCompare(b.emp_id);
        });

        const newItems = previewItems.filter(p => p.is_new);
        const existingItems = previewItems.filter(p => !p.is_new);
        const resignedItems = previewItems.filter(p => !p.is_active);
        const newlyResignedItems = previewItems.filter(p => p.is_status_changed_to_resigned);
        const onTrialItems = previewItems.filter(p => p.is_active && p.is_on_trial);
        const newlyPassedProbationItems = previewItems.filter(p => p.is_status_changed_to_passed_probation);
        const newlyOnTrialItems = previewItems.filter(p => p.is_status_changed_to_on_trial);
        const probationChangedItems = previewItems.filter(p => p.is_probation_status_changed);
        const missingSupItems = previewItems.filter(p => p.is_missing_supervisor);
        const diffSupItems = previewItems.filter(p => p.is_supervisor_different);

        return {
            ok: true,
            totalHumanSoft: hsEmployees.length,
            newCount: newItems.length,
            existingCount: existingItems.length,
            resignedCount: resignedItems.length,
            newlyResignedCount: newlyResignedItems.length,
            resignedUpdatedCount: 0,
            onTrialCount: onTrialItems.length,
            newlyPassedProbationCount: newlyPassedProbationItems.length,
            newlyOnTrialCount: newlyOnTrialItems.length,
            probationChangedCount: probationChangedItems.length,
            probationUpdatedCount: 0,
            passedProbationUpdatedCount: 0,
            missingSupervisorCount: missingSupItems.length,
            diffSupervisorCount: diffSupItems.length,
            supervisorUpdatedCount: 0,
            createdCount: 0,
            updatedCount: 0,
            skippedCount: 0,
            previewItems,
            errors: listRes.errors
        };
    }

    // Execute Sync (dryRun === false) — pre-cache departments and job positions once
    const [allDepts, allPositions] = await Promise.all([
        prisma.departments.findMany({ select: { id: true, name: true } }),
        prisma.job_positions.findMany({ select: { id: true, title: true } })
    ]);
    const deptMap = new Map(allDepts.map(d => [d.name.trim().toLowerCase(), d.id]));
    const posMap = new Map(allPositions.map(p => [p.title.trim().toLowerCase(), p.id]));

    let createdCount = 0;
    let updatedCount = 0;
    let resignedUpdatedCount = 0;
    let probationUpdatedCount = 0;
    let passedProbationUpdatedCount = 0;
    let supervisorUpdatedCount = 0;
    let skippedCount = 0;
    const errors: string[] = listRes.errors ? [...listRes.errors] : [];
    const deferredSupLinks: Array<{
        empId: string;
        sup1: string | null;
        sup2: string | null;
    }> = [];

    const employeesToSync = selectedSet
        ? hsEmployees.filter(hs => selectedSet.has(hs.employee_code.trim().toUpperCase()))
        : hsEmployees;

    // Report any explicitly requested emp_id that wasn't found in HumanSoft
    if (selectedSet) {
        for (const reqId of selectedSet) {
            if (!hsMap.has(reqId)) {
                errors.push(`[${reqId}] ไม่พบข้อมูลรหัสพนักงานนี้ใน HumanSoft`);
                skippedCount++;
            }
        }
    }

    for (const hs of employeesToSync) {
        try {
            const res = await upsertEmployeeFromHumanSoft(
                hs,
                {
                    allBranches,
                    topCheckinBranchesMap,
                    deptMap,
                    posMap,
                    validEmpIds,
                    activeEmpIds,
                },
                {
                    overwriteSupervisor: options.overwriteSupervisor,
                }
            );
            if (res.action === "created") {
                createdCount++;
            } else if (res.action === "updated") {
                updatedCount++;
            }
            if (res.markedResigned) {
                resignedUpdatedCount++;
            }
            if (res.probationChanged) {
                probationUpdatedCount++;
            }
            if (res.passedProbationUpdated) {
                passedProbationUpdatedCount++;
            }
            if (res.supervisorChanged) {
                supervisorUpdatedCount++;
            }
            if (res.deferredSupervisorId || res.deferredSecondarySupervisorId) {
                deferredSupLinks.push({
                    empId: res.employee.emp_id,
                    sup1: res.deferredSupervisorId || null,
                    sup2: res.deferredSecondarySupervisorId || null,
                });
            }
        } catch (err: any) {
            errors.push(`[${hs.employee_code}] ${err.message}`);
            skippedCount++;
        }
    }

    // Second pass: link any supervisor newly created later in the same sync batch
    for (const def of deferredSupLinks) {
        const nextSup1 = def.sup1 && validEmpIds.has(def.sup1) ? def.sup1 : undefined;
        const nextSup2 =
            def.sup2 && validEmpIds.has(def.sup2) && def.sup2 !== nextSup1
                ? def.sup2
                : undefined;
        if (nextSup1 || nextSup2) {
            try {
                await prisma.employees.update({
                    where: { emp_id: def.empId },
                    data: {
                        ...(nextSup1 ? { supervisor_id: nextSup1 } : {}),
                        ...(nextSup2 ? { secondary_supervisor_id: nextSup2 } : {}),
                    },
                });
                supervisorUpdatedCount++;
            } catch {
                // ignore deferred supervisor link failure
            }
        }
    }

    return {
        ok: true,
        totalHumanSoft: hsEmployees.length,
        selectedCount: selectedSet ? selectedSet.size : employeesToSync.length,
        newCount: 0,
        existingCount: hsEmployees.length,
        resignedUpdatedCount,
        probationUpdatedCount,
        passedProbationUpdatedCount,
        supervisorUpdatedCount,
        createdCount,
        updatedCount,
        skippedCount,
        errors: errors.length > 0 ? errors : undefined
    };
}

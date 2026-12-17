import { prisma } from "./prisma";
import { getAllApiKeys, getApiKey, humansoftFetch } from "./humansoft";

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
        select: { emp_id: true, pin_hash: true, line_user_id: true, is_active: true, branch_id: true, resignation_date: true }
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

    // Base salary (if available in raw or detail)
    const baseSalary = raw.salary != null && !isNaN(Number(raw.salary)) && Number(raw.salary) > 0
        ? Number(raw.salary)
        : undefined;

    if (existing) {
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
                ...(isActive ? {} : { is_on_trial: false }),
                base_salary: baseSalary !== undefined ? baseSalary : undefined,
            }
        });
        return {
            action: "updated" as const,
            employee: updated,
            markedResigned: !isActive,
            wasActiveBefore: Boolean(existing.is_active),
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
                base_salary: baseSalary !== undefined ? baseSalary : null,
                is_onboarding_complete: false,
                is_checkin_exempt: false,
                salary_type: "monthly"
            }
        });
        return {
            action: "created" as const,
            employee: created,
            markedResigned: !isActive,
            wasActiveBefore: false,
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
    }[];
}

/**
 * Synchronize all employees from HumanSoft into our database.
 * If `dryRun: true`, it will preview the differences without writing to DB.
 * If `selectedEmpIds` is provided, only those employees will be synchronized.
 */
export async function syncAllHumanSoftEmployees(options: { dryRun?: boolean; selectedEmpIds?: string[] } = {}): Promise<SyncResult> {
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
            select: { emp_id: true, name: true, is_active: true, branch_id: true, resignation_date: true }
        }),
        prisma.branches.findMany({
            select: { id: true, name: true }
        }),
        loadTopCheckinBranchesMap()
    ]);

    const existingMap = new Map(existingEmployees.map(e => [e.emp_id.trim().toUpperCase(), e]));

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
                resignation_date: resignDt ? resignDt.toISOString().split("T")[0] : (existingEmp?.resignation_date ? existingEmp.resignation_date.toISOString().split("T")[0] : null)
            };
        }));

        // Put newly-resigned (awaiting sync) and brand-new employees first so HR sees actionable rows immediately
        previewItems.sort((a, b) => {
            const rankA = a.is_status_changed_to_resigned ? 0 : a.is_new ? 1 : !a.is_active ? 2 : 3;
            const rankB = b.is_status_changed_to_resigned ? 0 : b.is_new ? 1 : !b.is_active ? 2 : 3;
            if (rankA !== rankB) return rankA - rankB;
            return a.emp_id.localeCompare(b.emp_id);
        });

        const newItems = previewItems.filter(p => p.is_new);
        const existingItems = previewItems.filter(p => !p.is_new);
        const resignedItems = previewItems.filter(p => !p.is_active);
        const newlyResignedItems = previewItems.filter(p => p.is_status_changed_to_resigned);

        return {
            ok: true,
            totalHumanSoft: hsEmployees.length,
            newCount: newItems.length,
            existingCount: existingItems.length,
            resignedCount: resignedItems.length,
            newlyResignedCount: newlyResignedItems.length,
            resignedUpdatedCount: 0,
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
    let skippedCount = 0;
    const errors: string[] = listRes.errors ? [...listRes.errors] : [];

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
            const res = await upsertEmployeeFromHumanSoft(hs, {
                allBranches,
                topCheckinBranchesMap,
                deptMap,
                posMap
            });
            if (res.action === "created") {
                createdCount++;
            } else if (res.action === "updated") {
                updatedCount++;
            }
            if (res.markedResigned) {
                resignedUpdatedCount++;
            }
        } catch (err: any) {
            errors.push(`[${hs.employee_code}] ${err.message}`);
            skippedCount++;
        }
    }

    return {
        ok: true,
        totalHumanSoft: hsEmployees.length,
        selectedCount: selectedSet ? selectedSet.size : employeesToSync.length,
        newCount: 0,
        existingCount: hsEmployees.length,
        resignedUpdatedCount,
        createdCount,
        updatedCount,
        skippedCount,
        errors: errors.length > 0 ? errors : undefined
    };
}

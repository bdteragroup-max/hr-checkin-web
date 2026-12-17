import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import path from "path";
import ExcelJS from "exceljs";
import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/adminAuth";
import { verifyToken } from "@/lib/jwt";
import { calculateAttendanceStats, AttendanceStats } from "@/lib/attendanceCalculator";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function toIsoDateStr(val: Date | string | null | undefined): string | null {
    if (!val) return null;
    if (typeof val === "string") {
        const m = val.match(/^(\d{4}-\d{2}-\d{2})/);
        if (m) return m[1];
    }
    const d = new Date(val);
    if (Number.isNaN(d.getTime())) return null;
    const yyyy = d.getUTCFullYear();
    const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
    const dd = String(d.getUTCDate()).padStart(2, "0");
    return `${yyyy}-${mm}-${dd}`;
}

function formatThaiBuddhistDate(val: Date | string | null | undefined): string {
    const iso = toIsoDateStr(val);
    if (!iso) return "-";
    const [y, m, d] = iso.split("-").map(Number);
    if (!y || !m || !d) return "-";
    return `${String(d).padStart(2, "0")}/${String(m).padStart(2, "0")}/${y + 543}`;
}

function resolveEvalPeriod(evalData: {
    year?: number | null;
    session_name?: string | null;
    period_start?: Date | string | null;
    period_end?: Date | string | null;
}): { start: string; end: string; isYearEnd: boolean; evalYear: number } {
    const evalYear = Number(evalData.year) || new Date().getFullYear();
    const isYearEnd = String(evalData.session_name || "").toLowerCase().includes("year-end");
    const defaultStart = isYearEnd ? `${evalYear}-07-01` : `${evalYear}-01-01`;
    const defaultEnd = isYearEnd ? `${evalYear}-12-31` : `${evalYear}-06-30`;
    return {
        start: toIsoDateStr(evalData.period_start) || defaultStart,
        end: toIsoDateStr(evalData.period_end) || defaultEnd,
        isYearEnd,
        evalYear,
    };
}

function resolveCompanyThaiName(empId: string, dbCompanyName?: string | null): string {
    if (dbCompanyName && dbCompanyName.trim()) return dbCompanyName.trim();
    const upper = (empId || "").toUpperCase();
    if (upper.startsWith("TP")) return "เทอรา เพาเวอร์ จำกัด";
    if (upper.startsWith("TG")) return "เทอรา กรุ๊ป จำกัด";
    if (upper.startsWith("TE")) return "เทอรา อิเล็คทริค จำกัด";
    return "เทอรา กรุ๊ป จำกัด";
}

function sanitizeSheetName(raw: string): string {
    const cleaned = raw.replace(/[\\/*?:\[\]]/g, " ").replace(/\s+/g, " ").trim();
    if (!cleaned) return "KPI Evaluation";
    return cleaned.slice(0, 31);
}

function splitCommentLines(text: string, maxLines: number, maxLenPerLine = 115): string[] {
    const normalized = (text || "").replace(/\r\n/g, "\n").trim();
    if (!normalized) return [];

    const rawParagraphs = normalized.split("\n").map((s) => s.trim()).filter(Boolean);
    const lines: string[] = [];

    for (const para of rawParagraphs) {
        let remaining = para;
        while (remaining.length > maxLenPerLine && lines.length < maxLines - 1) {
            let cut = remaining.lastIndexOf(" ", maxLenPerLine);
            if (cut < Math.floor(maxLenPerLine * 0.5)) {
                cut = maxLenPerLine;
            }
            lines.push(remaining.slice(0, cut).trim());
            remaining = remaining.slice(cut).trim();
        }
        if (remaining) {
            if (lines.length < maxLines) {
                lines.push(remaining);
            } else {
                lines[maxLines - 1] = `${lines[maxLines - 1]} ${remaining}`;
            }
        }
    }
    return lines.slice(0, maxLines);
}

function matchCoreValueRow(objective: string, usedRows: Set<number>): number | null {
    const text = (objective || "").trim();
    const numMatch = text.match(/^(\d{1,2})\s*\./);
    if (numMatch) {
        const n = Number(numMatch[1]);
        if (n >= 1 && n <= 15 && !usedRows.has(44 + n)) {
            return 44 + n;
        }
    }
    const keywordMap: Array<[string, number]> = [
        ["มาสาย", 57],
        ["ลาป่วย", 58],
        ["ลากิจ", 59],
        ["กิจกรรม", 56],
        ["เครื่องมือ", 55],
        ["ทรัพย์สิน", 55],
        ["ระเบียบวินัย", 54],
        ["สัมพันธภาพ", 53],
        ["มนุษยสัมพันธ์", 53],
        ["ริเริ่ม", 52],
        ["รับผิดชอบ", 51],
        ["เชื่อฟัง", 50],
        ["เรียนรู้", 49],
        ["รอบรู้", 48],
        ["ความตั้งใจ", 47],
        ["ขยัน", 47],
        ["ปริมาณงาน", 46],
        ["คุณภาพงาน", 45],
    ];
    for (const [kw, row] of keywordMap) {
        if (text.includes(kw) && !usedRows.has(row)) {
            return row;
        }
    }
    for (let r = 45; r <= 59; r++) {
        if (!usedRows.has(r)) return r;
    }
    return null;
}

function matchCompetencyRow(objective: string, usedRows: Set<number>): number | null {
    const text = (objective || "").trim();
    const numMatch = text.match(/^(\d)\s*\./);
    if (numMatch) {
        const n = Number(numMatch[1]);
        if (n >= 1 && n <= 5 && !usedRows.has(70 + n)) {
            return 70 + n;
        }
    }
    const keywordMap: Array<[string, number]> = [
        ["เปลี่ยนแปลง", 71],
        ["บริหารทีม", 72],
        ["พัฒนาผู้อื่น", 73],
        ["แก้ไขปัญหา", 74],
        ["ตัดสินใจ", 74],
        ["บริหารผลการปฏิบัติงาน", 75],
    ];
    for (const [kw, row] of keywordMap) {
        if (text.includes(kw) && !usedRows.has(row)) {
            return row;
        }
    }
    for (let r = 71; r <= 75; r++) {
        if (!usedRows.has(r)) return r;
    }
    return null;
}

function computeGrade(score: number): string {
    if (score >= 4.5) return "A";
    if (score >= 3.5) return "B";
    if (score >= 2.5) return "C";
    if (score >= 1.5) return "D";
    return "E";
}

export async function GET(
    _req: Request,
    { params }: { params: Promise<{ id: string }> }
) {
    try {
        const { id: idStr } = await params;
        const id = Number.parseInt(idStr, 10);
        if (!Number.isFinite(id) || id <= 0) {
            return NextResponse.json({ error: "INVALID_ID" }, { status: 400 });
        }

        // 1. Check Auth: Admin OR Authorized Supervisor / Employee
        let isAdmin = false;
        let viewerEmpId: string | null = null;

        try {
            await requireAdmin();
            isAdmin = true;
        } catch {
            isAdmin = false;
        }

        if (!isAdmin) {
            const cookieStore = await cookies();
            const userToken = cookieStore.get("token")?.value;
            if (!userToken) {
                return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
            }
            try {
                const decoded = verifyToken(userToken);
                viewerEmpId = decoded.emp_id;
            } catch {
                return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
            }
        }

        // 2. Load Evaluation + Employee + Items
        const evalData = await prisma.kpi_evaluations.findUnique({
            where: { id },
            include: {
                employee: {
                    select: {
                        emp_id: true,
                        name: true,
                        nickname: true,
                        hire_date: true,
                        company_id: true,
                        supervisor_id: true,
                        secondary_supervisor_id: true,
                        job_positions: { select: { title: true } },
                        departments: { select: { name: true } },
                        supervisor: { select: { emp_id: true, name: true } },
                        secondary_supervisor: { select: { emp_id: true, name: true } },
                    },
                },
                supervisor: { select: { emp_id: true, name: true } },
                items: { orderBy: { id: "asc" } },
            },
        });

        if (!evalData || !evalData.employee) {
            return NextResponse.json({ error: "EVALUATION_NOT_FOUND" }, { status: 404 });
        }

        const emp = evalData.employee;

        // Fetch co-evaluators & company name in parallel
        const [coEvalRows, companyRows] = await Promise.all([
            prisma
                .$queryRawUnsafe<Array<{ evaluator_id: string; name: string | null }>>(
                    `SELECT ec.evaluator_id, e.name
                     FROM employee_co_evaluators ec
                     LEFT JOIN employees e ON e.emp_id = ec.evaluator_id
                     WHERE ec.employee_id = $1
                     ORDER BY ec.id ASC;`,
                    emp.emp_id
                )
                .catch(() => []),
            emp.company_id
                ? prisma
                      .$queryRawUnsafe<Array<{ name: string | null }>>(
                          `SELECT name FROM companies WHERE id = $1 LIMIT 1;`,
                          emp.company_id
                      )
                      .catch(() => [])
                : Promise.resolve([]),
        ]);

        if (!isAdmin) {
            const allowedIds = new Set<string>(
                [
                    emp.emp_id,
                    evalData.supervisor_id || "",
                    emp.supervisor_id || "",
                    emp.secondary_supervisor_id || "",
                    ...coEvalRows.map((r) => r.evaluator_id),
                ].filter(Boolean)
            );
            if (!viewerEmpId || !allowedIds.has(viewerEmpId)) {
                return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
            }
        }

        const period = resolveEvalPeriod(evalData);

        // Fetch live/period attendance stats for items 13-15 (graceful fallback if unavailable)
        let attendanceStats: AttendanceStats | null = null;
        if (evalData.category === "ANNUAL" || evalData.category === "MID_YEAR") {
            attendanceStats = await calculateAttendanceStats(
                emp.emp_id,
                period.start,
                period.end
            ).catch(() => null);
        }

        // 3. Load Clean Excel Template
        const templatePath = path.join(
            process.cwd(),
            "public",
            "templates",
            "annual-kpi-individual-template.xlsx"
        );
        const wb = new ExcelJS.Workbook();
        await wb.xlsx.readFile(templatePath);
        wb.calcProperties.fullCalcOnLoad = true;

        const ws = wb.worksheets[0];
        ws.name = sanitizeSheetName(`${emp.emp_id} ${emp.name}`);

        // 4. Populate Header Info (Rows 2-6)
        const primaryEvaluatorName =
            evalData.supervisor?.name || emp.supervisor?.name || "-";
        const coEvaluatorNames = coEvalRows
            .map((r) => r.name)
            .filter((n): n is string => Boolean(n && n !== primaryEvaluatorName));
        const secondaryEvaluatorName =
            emp.secondary_supervisor?.name && emp.secondary_supervisor.name !== primaryEvaluatorName
                ? emp.secondary_supervisor.name
                : coEvaluatorNames.length > 0
                  ? coEvaluatorNames.join(", ")
                  : "-";

        const sessionDisplay = period.isYearEnd
            ? `Year-End Assessment (12/${period.evalYear}) [${formatThaiBuddhistDate(period.start)} - ${formatThaiBuddhistDate(period.end)}]`
            : `Mid-Year Assessment (06/${period.evalYear}) [${formatThaiBuddhistDate(period.start)} - ${formatThaiBuddhistDate(period.end)}]`;

        ws.getCell("C2").value = emp.name || "-";
        ws.getCell("K2").value = emp.emp_id || "-";
        ws.getCell("C3").value = emp.job_positions?.title || "-";
        ws.getCell("K3").value = emp.departments?.name || "-";
        ws.getCell("C4").value = resolveCompanyThaiName(emp.emp_id, companyRows[0]?.name);
        ws.getCell("K4").value = formatThaiBuddhistDate(emp.hire_date);
        ws.getCell("C5").value = primaryEvaluatorName;
        ws.getCell("K5").value = secondaryEvaluatorName;
        ws.getCell("C6").value = sessionDisplay;

        // 5. Populate Part 1: KPI Objectives (Slots: 22..26 and 28..33)
        const kpiSlots = [22, 23, 24, 25, 26, 28, 29, 30, 31, 32, 33];
        const kpiItems = evalData.items.filter(
            (it) => it.section === "KPI" || !it.section
        );

        let totalWeightDecimal = 0;
        let s1EmpSum = 0;
        let s1SupSum = 0;
        let hasAnyEmpKpi = false;
        let hasAnySupKpi = false;

        kpiItems.slice(0, kpiSlots.length).forEach((it, idx) => {
            const r = kpiSlots[idx];
            const rawObj = (it.objective || "").trim();
            const numberedObj = /^\d+\s*\./.test(rawObj) ? rawObj : `${idx + 1}. ${rawObj}`;

            const wDecimal = Number(it.weight || 0) / 100;
            totalWeightDecimal += wDecimal;

            const empScore = Number(it.employee_score || 0);
            const supScore = Number(it.supervisor_score || 0);

            const empWeighted = empScore > 0 ? empScore * wDecimal : null;
            const supWeighted = supScore > 0 ? supScore * wDecimal : null;

            if (empWeighted !== null) {
                s1EmpSum += empWeighted;
                hasAnyEmpKpi = true;
            }
            if (supWeighted !== null) {
                s1SupSum += supWeighted;
                hasAnySupKpi = true;
            }

            ws.getCell(`A${r}`).value = numberedObj;
            ws.getCell(`F${r}`).value = it.indicator || "";
            ws.getCell(`J${r}`).value = wDecimal;
            ws.getCell(`K${r}`).value = it.result_description || "";
            ws.getCell(`M${r}`).value = empScore > 0 ? empScore : null;
            ws.getCell(`N${r}`).value = {
                formula: `IF(OR(M${r}="",M${r}=0),"",M${r}*J${r})`,
                result: empWeighted !== null ? Number(empWeighted.toFixed(4)) : "",
            };
            ws.getCell(`O${r}`).value = supScore > 0 ? supScore : null;
            ws.getCell(`P${r}`).value = {
                formula: `IF(OR(O${r}="",O${r}=0),"",O${r}*J${r})`,
                result: supWeighted !== null ? Number(supWeighted.toFixed(4)) : "",
            };

            ws.getCell(`R${r}`).value = it.target_1 || null;
            ws.getCell(`S${r}`).value = it.target_2 || null;
            ws.getCell(`T${r}`).value = it.target_3 || null;
            ws.getCell(`U${r}`).value = it.target_4 || null;
            ws.getCell(`V${r}`).value = it.target_5 || null;

            // Expand row height if objective or result text is long so print view doesn't clip
            const objLines = Math.ceil(numberedObj.length / 36) + (numberedObj.split("\n").length - 1);
            const resLines = Math.ceil((it.result_description || "").length / 26) + ((it.result_description || "").split("\n").length - 1);
            const neededHeight = Math.max(objLines, resLines) * 16 + 14;
            const currentHeight = ws.getRow(r).height || 60;
            if (neededHeight > currentHeight) {
                ws.getRow(r).height = Math.min(neededHeight, 180);
            }
        });

        ws.getCell("J20").value = {
            formula: "SUM(J22:J26,J28:J33)",
            result: Number(totalWeightDecimal.toFixed(4)),
        };
        ws.getCell("N34").value = {
            formula: 'IF(SUM(N22:N26,N28:N33)=0,"",SUM(N22:N26,N28:N33))',
            result: hasAnyEmpKpi ? Number(s1EmpSum.toFixed(4)) : "",
        };
        ws.getCell("P34").value = {
            formula: 'IF(SUM(P22:P26,P28:P33)=0,"",SUM(P22:P26,P28:P33))',
            result: hasAnySupKpi ? Number(s1SupSum.toFixed(4)) : "",
        };

        // 6. Populate Part 2: Core Values (Rows 45..59)
        if (attendanceStats) {
            ws.getCell("A57").value = {
                richText: [
                    {
                        font: { bold: true, size: 10, name: "Angsana New", family: 1 },
                        text: `13. มาสาย  จำนวน  ${attendanceStats.latenessCount}  ครั้ง`,
                    },
                    {
                        font: { size: 10, name: "Angsana New", family: 1 },
                        text: "\nไม่เข้างานสาย และมาทำงานตรงเวลาที่บริษัทกำหนด อย่างสม่ำเสมอ\n\n( 0 ครั้ง = 5 คะแนน , 1-2 ครั้ง = 4 คะแนน , 3-5 ครั้ง = 3 คะแนน , 6-10 ครั้ง = 2 คะแนน ,  >11 ครั้ง = 1 คะแนน )",
                    },
                ],
            };
            ws.getCell("A58").value = {
                richText: [
                    {
                        font: { bold: true, size: 10, name: "Angsana New", family: 1 },
                        text: `14. ลาป่วย  จำนวน  ${attendanceStats.sickLeaveCount}  ครั้ง`,
                    },
                    {
                        font: { size: 10, name: "Angsana New", family: 1 },
                        text: "\nสุขภาพแข็งแรง ไม่ลาป่วยเกินความจำเป็น\n\n( 0 ครั้ง = 5 คะแนน , 1 ครั้ง = 4 คะแนน , 2 ครั้ง = 3 คะแนน , 3-4 ครั้ง = 2 คะแนน ,  >5 ครั้ง = 1 คะแนน )",
                    },
                ],
            };
            ws.getCell("A59").value = {
                richText: [
                    {
                        font: { bold: true, size: 10, name: "Angsana New", family: 1 },
                        text: `15. ลากิจ  จำนวน  ${attendanceStats.personalLeaveCount}  ครั้ง`,
                    },
                    {
                        font: { size: 10, name: "Angsana New", family: 1 },
                        text: "\nสามารถบริหารวันลางานให้อยู่ในความเหมาะสม\n\n( 0 ครั้ง = 5 คะแนน , 1 ครั้ง = 4 คะแนน , 2 ครั้ง = 3 คะแนน , 3-4 ครั้ง = 2 คะแนน ,  >5 ครั้ง = 1 คะแนน )",
                    },
                ],
            };
        }

        const coreItems = evalData.items.filter((it) => it.section === "CORE_VALUE");
        const usedCoreRows = new Set<number>();
        const empP2Scores: number[] = [];
        const supP2Scores: number[] = [];

        for (const it of coreItems) {
            const targetRow = matchCoreValueRow(it.objective, usedCoreRows);
            if (!targetRow) continue;
            usedCoreRows.add(targetRow);

            const empScore = Number(it.employee_score || 0);
            const supScore = Number(it.supervisor_score || 0);

            let resDesc = (it.result_description || "").trim();
            if (!resDesc && attendanceStats) {
                if (targetRow === 57) resDesc = `มาสาย ${attendanceStats.latenessCount} ครั้ง`;
                else if (targetRow === 58) resDesc = `ลาป่วย ${attendanceStats.sickLeaveCount} ครั้ง`;
                else if (targetRow === 59) resDesc = `ลากิจ ${attendanceStats.personalLeaveCount} ครั้ง`;
            }

            if (empScore > 0) empP2Scores.push(empScore);
            if (supScore > 0) supP2Scores.push(supScore);

            ws.getCell(`J${targetRow}`).value = empScore > 0 ? empScore : null;
            ws.getCell(`K${targetRow}`).value = supScore > 0 ? supScore : null;
            ws.getCell(`L${targetRow}`).value = resDesc || null;
        }

        const s2EmpAvg =
            empP2Scores.length > 0
                ? empP2Scores.reduce((a, b) => a + b, 0) / empP2Scores.length
                : null;
        const s2SupAvg =
            supP2Scores.length > 0
                ? supP2Scores.reduce((a, b) => a + b, 0) / supP2Scores.length
                : null;

        ws.getCell("J60").value = {
            formula: 'IF(COUNT(J45:J59)=0,"",AVERAGE(J45:J59))',
            result: s2EmpAvg !== null ? Number(s2EmpAvg.toFixed(4)) : "",
        };
        ws.getCell("K60").value = {
            formula: 'IF(COUNT(K45:K59)=0,"",AVERAGE(K45:K59))',
            result: s2SupAvg !== null ? Number(s2SupAvg.toFixed(4)) : "",
        };

        // 7. Populate Part 3: Leadership Competencies (Rows 71..75)
        const compItems = evalData.items.filter((it) => it.section === "COMPETENCY");
        const usedCompRows = new Set<number>();
        const empP3Scores: number[] = [];
        const supP3Scores: number[] = [];

        for (const it of compItems) {
            const targetRow = matchCompetencyRow(it.objective, usedCompRows);
            if (!targetRow) continue;
            usedCompRows.add(targetRow);

            const empScore = Number(it.employee_score || 0);
            const supScore = Number(it.supervisor_score || 0);

            if (empScore > 0) empP3Scores.push(empScore);
            if (supScore > 0) supP3Scores.push(supScore);

            ws.getCell(`J${targetRow}`).value = empScore > 0 ? empScore : null;
            ws.getCell(`K${targetRow}`).value = supScore > 0 ? supScore : null;
            ws.getCell(`L${targetRow}`).value = (it.result_description || "").trim() || null;
        }

        const s3EmpAvg =
            empP3Scores.length > 0
                ? empP3Scores.reduce((a, b) => a + b, 0) / empP3Scores.length
                : null;
        const s3SupAvg =
            supP3Scores.length > 0
                ? supP3Scores.reduce((a, b) => a + b, 0) / supP3Scores.length
                : null;

        ws.getCell("J76").value = {
            formula: 'IF(COUNT(J71:J75)=0,"",AVERAGE(J71:J75))',
            result: s3EmpAvg !== null ? Number(s3EmpAvg.toFixed(4)) : "",
        };
        ws.getCell("K76").value = {
            formula: 'IF(COUNT(K71:K75)=0,"",AVERAGE(K71:K75))',
            result: s3SupAvg !== null ? Number(s3SupAvg.toFixed(4)) : "",
        };

        // 8. Populate Part 4: Development Plan (Rows 83..87)
        const devItems = evalData.items.filter((it) => it.section === "DEVELOPMENT");
        devItems.slice(0, 5).forEach((it, idx) => {
            const r = 83 + idx;
            const rawObj = (it.objective || "").trim();
            const numberedObj =
                rawObj && !/^\d+\s*\./.test(rawObj) ? `${idx + 1}. ${rawObj}` : rawObj;
            ws.getCell(`A${r}`).value = numberedObj || null;
            ws.getCell(`E${r}`).value = (it.indicator || "").trim() || null;
            ws.getCell(`J${r}`).value = (it.target_1 || "").trim() || null;
            ws.getCell(`M${r}`).value = (it.result_description || "").trim() || null;
        });

        // 9. Populate Part 5: Overall Evaluation & Weight Alignment (Rows 92..106)
        // Determine whether this evaluation uses 70/30 (standard web Annual KPI: 70% KPI + 20% P2 + 10% P3, or 70% KPI + 30% P2)
        // or 80/20 (legacy admin override without P3).
        const hasP3 = compItems.length > 0;
        const savedSupTotal = Number(evalData.total_supervisor_score || 0);

        const s1Sup = hasAnySupKpi ? s1SupSum : 0;
        const s2Sup = s2SupAvg ?? 0;
        const s3Sup = s3SupAvg ?? 0;

        const score70 = hasP3
            ? s1Sup * 0.7 + s2Sup * 0.2 + s3Sup * 0.1
            : s1Sup * 0.7 + s2Sup * 0.3;
        const score80 = hasP3
            ? s1Sup * 0.8 + ((s2Sup + s3Sup) / 2) * 0.2
            : s1Sup * 0.8 + s2Sup * 0.2;

        const use8020 =
            savedSupTotal > 0 &&
            hasAnySupKpi &&
            Math.abs(savedSupTotal - score80) + 0.005 < Math.abs(savedSupTotal - score70);

        const w1 = use8020 ? 0.8 : 0.7;
        const w23 = use8020 ? 0.2 : 0.3;

        // Weighted combined P2 & P3 average so that K77 * w23 matches exact web score
        let s23EmpCombined: number | null = null;
        let s23SupCombined: number | null = null;

        if (!use8020 && hasP3) {
            // 20% Part 2 + 10% Part 3 => weighted 2:1 inside the 30% bucket
            if (s2EmpAvg !== null && s3EmpAvg !== null) {
                s23EmpCombined = (s2EmpAvg * 2 + s3EmpAvg) / 3;
            } else {
                s23EmpCombined = s2EmpAvg ?? s3EmpAvg;
            }

            if (s2SupAvg !== null && s3SupAvg !== null) {
                s23SupCombined = (s2SupAvg * 2 + s3SupAvg) / 3;
            } else {
                s23SupCombined = s2SupAvg ?? s3SupAvg;
            }

            ws.getCell("J77").value = {
                formula: 'IF(COUNT(J60,J76)=0,"",IF(J76="",J60,IF(J60="",J76,(J60*2+J76)/3)))',
                result: s23EmpCombined !== null ? Number(s23EmpCombined.toFixed(4)) : "",
            };
            ws.getCell("K77").value = {
                formula: 'IF(COUNT(K60,K76)=0,"",IF(K76="",K60,IF(K60="",K76,(K60*2+K76)/3)))',
                result: s23SupCombined !== null ? Number(s23SupCombined.toFixed(4)) : "",
            };
        } else {
            const empParts = [s2EmpAvg, s3EmpAvg].filter((v): v is number => v !== null);
            const supParts = [s2SupAvg, s3SupAvg].filter((v): v is number => v !== null);
            s23EmpCombined =
                empParts.length > 0
                    ? empParts.reduce((a, b) => a + b, 0) / empParts.length
                    : null;
            s23SupCombined =
                supParts.length > 0
                    ? supParts.reduce((a, b) => a + b, 0) / supParts.length
                    : null;

            ws.getCell("J77").value = {
                formula: 'IF(COUNT(J60,J76)=0,"",AVERAGE(J60,J76))',
                result: s23EmpCombined !== null ? Number(s23EmpCombined.toFixed(4)) : "",
            };
            ws.getCell("K77").value = {
                formula: 'IF(COUNT(K60,K76)=0,"",AVERAGE(K60,K76))',
                result: s23SupCombined !== null ? Number(s23SupCombined.toFixed(4)) : "",
            };
        }

        ws.getCell("L92").value = w1;
        ws.getCell("L93").value = w23;

        const n92Val = hasAnyEmpKpi ? s1EmpSum * w1 : null;
        const o92Val = hasAnySupKpi ? s1SupSum * w1 : null;
        const n93Val = s23EmpCombined !== null ? s23EmpCombined * w23 : null;
        const o93Val = s23SupCombined !== null ? s23SupCombined * w23 : null;

        const finalEmpTotal =
            n92Val !== null || n93Val !== null ? (n92Val || 0) + (n93Val || 0) : null;
        const finalSupTotal =
            o92Val !== null || o93Val !== null ? (o92Val || 0) + (o93Val || 0) : null;
        const finalGrade =
            finalSupTotal !== null
                ? evalData.grade || computeGrade(finalSupTotal)
                : "";

        ws.getCell("J92").value = {
            formula: "N34",
            result: hasAnyEmpKpi ? Number(s1EmpSum.toFixed(4)) : "",
        };
        ws.getCell("K92").value = {
            formula: "P34",
            result: hasAnySupKpi ? Number(s1SupSum.toFixed(4)) : "",
        };
        ws.getCell("N92").value = {
            formula: 'IF(J92="","",J92*L92)',
            result: n92Val !== null ? Number(n92Val.toFixed(4)) : "",
        };
        ws.getCell("O92").value = {
            formula: 'IF(K92="","",K92*L92)',
            result: o92Val !== null ? Number(o92Val.toFixed(4)) : "",
        };

        ws.getCell("J93").value = {
            formula: "J77",
            result: s23EmpCombined !== null ? Number(s23EmpCombined.toFixed(4)) : "",
        };
        ws.getCell("K93").value = {
            formula: "K77",
            result: s23SupCombined !== null ? Number(s23SupCombined.toFixed(4)) : "",
        };
        ws.getCell("N93").value = {
            formula: 'IF(J93="","",J93*L93)',
            result: n93Val !== null ? Number(n93Val.toFixed(4)) : "",
        };
        ws.getCell("O93").value = {
            formula: 'IF(K93="","",K93*L93)',
            result: o93Val !== null ? Number(o93Val.toFixed(4)) : "",
        };

        const w1Label = Math.round(w1 * 100);
        const w23Label = Math.round(w23 * 100);
        const weightFormulaDetail =
            !use8020 && hasP3
                ? `\nคำนวณคะแนนสุดท้าย:\nนำคะแนนส่วนที่ 1 คูณน้ำหนัก ${w1Label}% และคะแนนส่วนที่ 2 (20%) + ส่วนที่ 3 (10%) รวมน้ำหนัก ${w23Label}% แล้วนำผลที่ได้มารวมกัน\n`
                : `\nคำนวณคะแนนสุดท้าย:\nนำคะแนนส่วนที่ 1 คูณน้ำหนัก ${w1Label}% และคะแนนเฉลี่ยส่วนที่ 2 และ 3 คูณน้ำหนัก ${w23Label}% แล้วนำผลที่ได้มารวมกัน\n`;

        ws.getCell("A94").value = {
            richText: [
                { font: { bold: true, size: 10, name: "Angsana New", family: 1 }, text: "รวมคะแนนทั้งหมด" },
                { font: { size: 10, name: "Angsana New", family: 1 }, text: weightFormulaDetail },
                { font: { bold: true, size: 10, name: "Angsana New", family: 1 }, text: "คะแนนที่สูงสุดที่สามารถทำได้คือ 5.0" },
            ],
        };

        ws.getCell("N94").value = {
            formula: 'IF(COUNT(N92:N93)=0,"",SUM(N92:N93))',
            result: finalEmpTotal !== null ? Number(finalEmpTotal.toFixed(4)) : "",
        };
        ws.getCell("O94").value = {
            formula: 'IF(COUNT(O92:O93)=0,"",SUM(O92:O93))',
            result: finalSupTotal !== null ? Number(finalSupTotal.toFixed(4)) : "",
        };
        ws.getCell("O95").value = {
            formula: 'IF(O94="","",IF(O94>=4.5,"A",IF(O94>=3.5,"B",IF(O94>=2.5,"C",IF(O94>=1.5,"D","E")))))',
            result: finalGrade,
        };

        // Header summary formula in K6
        ws.getCell("K6").value = {
            formula: 'IF(O94="","-",TEXT(O94,"0.00")&" (เกรด "&O95&")")',
            result:
                finalSupTotal !== null && finalGrade
                    ? `${finalSupTotal.toFixed(2)} (เกรด ${finalGrade})`
                    : "-",
        };

        // 10. Salary Recommendation Checkboxes (Row 98: Wingdings "o" = ☐, "\u00FE" = ☑)
        const isEvaluatedBySupervisor = [
            "PENDING_APPROVAL",
            "pending_approval",
            "completed",
            "APPROVED",
        ].includes(evalData.status || "");

        if (isEvaluatedBySupervisor && evalData.recommend_salary !== null && evalData.recommend_salary !== undefined) {
            ws.getCell("B98").value = evalData.recommend_salary ? "\u00FE" : "o";
            ws.getCell("H98").value = evalData.recommend_salary ? "o" : "\u00FE";
        } else {
            ws.getCell("B98").value = "o";
            ws.getCell("H98").value = "o";
        }

        // 11. Evaluator & Employee Comments (Rows 99..101)
        const supComment = (evalData.supervisor_comment || "").trim();
        const empComment = (evalData.employee_comment || "").trim();

        if (empComment) {
            const supLines = splitCommentLines(supComment, 2);
            ws.getCell("B99").value = supLines[0] || null;
            ws.getCell("B100").value = supLines[1] || null;
            ws.getCell("B101").value = `ความเห็นพนักงาน: ${empComment}`;
        } else {
            const supLines = splitCommentLines(supComment, 3);
            ws.getCell("B99").value = supLines[0] || null;
            ws.getCell("B100").value = supLines[1] || null;
            ws.getCell("B101").value = supLines[2] || null;
        }

        // 12. Signatures & Dates (Rows 104 & 106)
        const evalDateThai = formatThaiBuddhistDate(
            evalData.evaluation_date || evalData.updated_at || evalData.created_at
        );
        const hasEmployeeSubmitted = evalData.status !== "draft" && (hasAnyEmpKpi || empP2Scores.length > 0);

        if (hasEmployeeSubmitted) {
            ws.getCell("C104").value = emp.name;
            ws.getCell("C106").value = evalDateThai;
        }
        if (isEvaluatedBySupervisor) {
            ws.getCell("H104").value = primaryEvaluatorName !== "-" ? primaryEvaluatorName : null;
            ws.getCell("H106").value = evalDateThai;
            if (evalData.status === "APPROVED" && secondaryEvaluatorName !== "-") {
                ws.getCell("M104").value = secondaryEvaluatorName;
                ws.getCell("M106").value = evalDateThai;
            }
        }

        // Re-ensure clean page breaks for Landscape A4 printing
        (ws as unknown as { rowBreaks?: unknown[] }).rowBreaks = [];
        for (const brkRow of [26, 34, 60, 77, 88]) {
            ws.getRow(brkRow).addPageBreak();
        }

        const buffer = await wb.xlsx.writeBuffer();

        const sessionTag = period.isYearEnd ? "Year-End" : "Mid-Year";
        const safeEmpName = (emp.name || emp.emp_id).replace(/[\\/:*?"<>|]/g, "_").trim();
        const thaiFileName = `แบบประเมินผลการปฏิบัติงานประจำปี_${sessionTag}_${period.evalYear}_${emp.emp_id}_${safeEmpName}.xlsx`;
        const asciiFallbackName = `KPI_${sessionTag}_${period.evalYear}_${emp.emp_id}.xlsx`;

        return new NextResponse(buffer as BodyInit, {
            status: 200,
            headers: {
                "Content-Type":
                    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                "Content-Disposition": `attachment; filename="${asciiFallbackName}"; filename*=UTF-8''${encodeURIComponent(thaiFileName)}`,
                "Cache-Control": "no-store",
            },
        });
    } catch (e: unknown) {
        console.error("[INDIVIDUAL KPI EXCEL ERROR]", e);
        const msg = e instanceof Error ? e.message : "INTERNAL_ERROR";
        return NextResponse.json({ error: msg }, { status: 500 });
    }
}

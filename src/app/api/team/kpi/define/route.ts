    import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { verifyToken } from "@/lib/jwt";
import { cookies } from "next/headers";
import { sendKpiDefineNotification } from "@/utils/lineMessaging";

export const runtime = "nodejs";

export async function POST(req: Request) {
    const token = (await cookies()).get("token")?.value;
    if (!token) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });

    try {
        const decoded = verifyToken(token);
        const supervisorId = decoded.emp_id;

        const body = await req.json();
        const { emp_id, items, period_start, period_end, category, year, session_name, evaluation_no } = body;

        if (!emp_id || !items || !Array.isArray(items) || items.length === 0) {
            return NextResponse.json({ error: "INVALID_DATA" }, { status: 400 });
        }

        // Strict primary-supervisor enforcement: co-evaluators / secondary supervisors cannot define or edit KPI targets on behalf of the primary supervisor
        const targetEmployee = await prisma.employees.findUnique({
            where: { emp_id },
            select: {
                emp_id: true,
                supervisor_id: true,
                line_user_id: true,
                supervisor: { select: { name: true } }
            }
        });

        if (!targetEmployee) {
            return NextResponse.json({ error: "EMPLOYEE_NOT_FOUND" }, { status: 404 });
        }

        if (targetEmployee.supervisor_id !== supervisorId) {
            return NextResponse.json(
                {
                    error: "FORBIDDEN_CO_EVALUATOR",
                    message: `เฉพาะหัวหน้างานหลัก (${targetEmployee.supervisor?.name || targetEmployee.supervisor_id || "-"}) เท่านั้นที่สามารถกำหนดและแก้ไข KPI ได้ ผู้ประเมินร่วมไม่สามารถดำเนินการแทนหัวหน้าได้`
                },
                { status: 403 }
            );
        }

        // Validate total weight (Part 1 KPI items should sum to 100)
        const kpiOnlyItems = items.filter((it: any) => !it.section || it.section === "KPI");
        const totalWeight = kpiOnlyItems.reduce((sum: number, item: any) => sum + Number(item.weight), 0);
        if (Math.abs(totalWeight - 100) > 0.01) {
            return NextResponse.json({ error: "TOTAL_WEIGHT_MUST_BE_100" }, { status: 400 });
        }

        const currentCategory = category || "PROBATION";
        const currentYear = year ? Number(year) : new Date().getFullYear();
        const isYearEndAnnual =
            currentCategory === "ANNUAL" &&
            String(session_name || "").toLowerCase().includes("year-end");
        const resolvedSessionName =
            currentCategory === "ANNUAL"
                ? (isYearEndAnnual ? "Year-End Assessment" : (session_name || "Mid-Year Assessment"))
                : (session_name || null);
        const currentRound =
            currentCategory === "ANNUAL"
                ? (isYearEndAnnual ? 2 : 1)
                : (evaluation_no ? Number(evaluation_no) : (currentCategory === "MONTHLY" ? new Date().getMonth() + 1 : undefined));

        // Check if there's an existing evaluation for THIS exact category/year/session(or round)
        const existing = await prisma.kpi_evaluations.findFirst({
            where:
                currentCategory === "ANNUAL"
                    ? {
                        emp_id,
                        category: "ANNUAL",
                        year: currentYear,
                        ...(isYearEndAnnual
                            ? { session_name: { contains: "Year-End", mode: "insensitive" } }
                            : {
                                OR: [
                                    { session_name: null },
                                    { session_name: { contains: "Mid-Year", mode: "insensitive" } }
                                ]
                            })
                    }
                    : {
                        emp_id,
                        status: { notIn: ["completed", "APPROVED"] },
                        category: currentCategory,
                        year: currentYear,
                        ...(currentRound ? { evaluation_no: currentRound } : {})
                    }
        });

        if (existing) {
            // Allow updating if it is still in draft or pending_employee
            if (existing.status !== "draft" && existing.status !== "pending_employee") {
                 return NextResponse.json({ error: "CANNOT_UPDATE_ONGOING_EVALUATION" }, { status: 400 });
            }

            // Update existing items in-place to preserve item IDs (prevents P2025 if employee already has /kpi/self-rate open)
            const existingDbItems = await prisma.kpi_items.findMany({
                where: { kpi_evaluation_id: existing.id },
                orderBy: { id: "asc" }
            });
            const existingById = new Map(existingDbItems.map(i => [i.id, i]));
            const usedDbIds = new Set<number>();
            const txOps: any[] = [];

            for (const it of items) {
                const sec = String(it.section || "KPI");
                const rawId = it.id != null ? Number(it.id) : NaN;
                let matched =
                    Number.isFinite(rawId) && existingById.has(rawId) && !usedDbIds.has(rawId)
                        ? existingById.get(rawId)
                        : undefined;

                if (!matched) {
                    const normObj = String(it.objective || "").trim().toLowerCase();
                    matched =
                        existingDbItems.find(
                            dbIt =>
                                !usedDbIds.has(dbIt.id) &&
                                dbIt.section === sec &&
                                dbIt.objective.trim().toLowerCase() === normObj
                        ) ||
                        existingDbItems.find(
                            dbIt => !usedDbIds.has(dbIt.id) && dbIt.section === sec
                        );
                }

                if (matched) {
                    usedDbIds.add(matched.id);
                    txOps.push(
                        prisma.kpi_items.update({
                            where: { id: matched.id },
                            data: {
                                objective: it.objective,
                                indicator: it.indicator,
                                weight: it.weight,
                                target_1: it.target_1,
                                target_2: it.target_2,
                                target_3: it.target_3,
                                target_4: it.target_4,
                                target_5: it.target_5,
                                section: sec
                            }
                        })
                    );
                } else {
                    txOps.push(
                        prisma.kpi_items.create({
                            data: {
                                kpi_evaluation_id: existing.id,
                                objective: it.objective,
                                indicator: it.indicator,
                                weight: it.weight,
                                target_1: it.target_1,
                                target_2: it.target_2,
                                target_3: it.target_3,
                                target_4: it.target_4,
                                target_5: it.target_5,
                                section: sec
                            }
                        })
                    );
                }
            }

            const idsToDelete = existingDbItems
                .filter(dbIt => dbIt.section !== "DEVELOPMENT" && !usedDbIds.has(dbIt.id))
                .map(dbIt => dbIt.id);

            if (idsToDelete.length > 0) {
                txOps.push(
                    prisma.kpi_items.deleteMany({
                        where: { id: { in: idsToDelete } }
                    })
                );
            }

            txOps.push(
                prisma.kpi_evaluations.update({
                    where: { id: existing.id },
                    data: {
                        supervisor_id: supervisorId,
                        period_start: period_start ? new Date(period_start) : null,
                        period_end: period_end ? new Date(period_end) : null,
                        session_name: resolvedSessionName || existing.session_name,
                        evaluation_no: currentRound || existing.evaluation_no,
                        status: "pending_employee",
                        updated_at: new Date()
                    }
                })
            );

            await prisma.$transaction(txOps);

            // Notify Employee
            const employee = await prisma.employees.findUnique({
                where: { emp_id },
                select: { line_user_id: true }
            });
            const supervisor = await prisma.employees.findUnique({
                where: { emp_id: supervisorId },
                select: { name: true }
            });

            if (employee?.line_user_id) {
                await sendKpiDefineNotification(employee.line_user_id, {
                    evaluationNo: existing.evaluation_no,
                    supervisorName: supervisor?.name || "หัวหน้างาน"
                });
            }

            return NextResponse.json({ ok: true, id: existing.id });
        }

        let nextNo = currentRound;
        if (!nextNo) {
            const lastEval = await prisma.kpi_evaluations.findFirst({
                where: { 
                    emp_id,
                    category: currentCategory 
                },
                orderBy: { evaluation_no: "desc" }
            });
            nextNo = (lastEval?.evaluation_no || 0) + 1;
        }

        const newEval = await prisma.kpi_evaluations.create({
            data: {
                emp_id,
                supervisor_id: supervisorId,
                evaluation_no: nextNo,
                category: currentCategory,
                year: currentYear,
                session_name: resolvedSessionName,
                period_start: period_start ? new Date(period_start) : null,
                period_end: period_end ? new Date(period_end) : null,
                status: "pending_employee",
                items: {
                    create: items.map(it => ({
                        objective: it.objective,
                        indicator: it.indicator,
                        weight: it.weight,
                        target_1: it.target_1,
                        target_2: it.target_2,
                        target_3: it.target_3,
                        target_4: it.target_4,
                        target_5: it.target_5,
                        section: it.section || "KPI"
                    }))
                }
            }
        });

        // Notify Employee
        const employee = await prisma.employees.findUnique({
            where: { emp_id },
            select: { line_user_id: true }
        });
        const supervisor = await prisma.employees.findUnique({
            where: { emp_id: supervisorId },
            select: { name: true }
        });

        if (employee?.line_user_id) {
            await sendKpiDefineNotification(employee.line_user_id, {
                evaluationNo: nextNo,
                supervisorName: supervisor?.name || "หัวหน้างาน"
            });
        }

        return NextResponse.json({ ok: true, id: newEval.id });
    } catch (e: any) {
        console.error("[API/KPI/DEFINE] Error:", e);
        return NextResponse.json({ error: "INTERNAL_ERROR" }, { status: 500 });
    }
}

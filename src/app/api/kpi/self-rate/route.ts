import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { verifyToken } from "@/lib/jwt";
import { cookies } from "next/headers";
import { sendKpiSelfRateNotification } from "@/utils/lineMessaging";

export const runtime = "nodejs";

function clampScore(val: unknown): number {
    const n = Number(val);
    if (!Number.isFinite(n)) return 0;
    return Math.min(5, Math.max(0, Math.round(n)));
}

export async function POST(req: Request) {
    const token = (await cookies()).get("token")?.value;
    if (!token) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });

    try {
        const decoded = verifyToken(token);
        const empId = decoded.emp_id;

        const body = await req.json();
        const { evaluation_id, items, employee_comment } = body;
        const evalId = Number(evaluation_id);

        if (!Number.isFinite(evalId) || !items || !Array.isArray(items)) {
            return NextResponse.json({ error: "INVALID_DATA" }, { status: 400 });
        }

        const evaluation = await prisma.kpi_evaluations.findUnique({
            where: { id: evalId }
        });

        if (!evaluation || evaluation.emp_id !== empId) {
            return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
        }

        if (evaluation.status !== "pending_employee") {
            return NextResponse.json(
                {
                    error: "WRONG_STATUS",
                    alreadySubmitted: evaluation.status !== "draft",
                    message:
                        evaluation.status !== "draft"
                            ? "แบบประเมินนี้ถูกส่งผลการประเมินตนเองเรียบร้อยแล้ว"
                            : "แบบประเมินนี้ยังไม่เปิดให้ประเมินตนเอง"
                },
                { status: 400 }
            );
        }

        // Load current DB items in deterministic order
        const existingItems = await prisma.kpi_items.findMany({
            where: { kpi_evaluation_id: evalId },
            orderBy: { id: "asc" }
        });
        const itemMap = new Map(existingItems.map(i => [i.id, i]));
        const matchedDbIds = new Set<number>();

        const txOps: any[] = [];
        const scoredRecords: Array<{ section: string; weight: number; score: number }> = [];

        for (const it of items) {
            const incomingSection = String(it?.section || "").trim().toUpperCase();
            const incomingId = it?.id != null ? Number(it.id) : NaN;
            const score = clampScore(it?.employee_score);

            // Handle Part 4: Personal Development Goals (DEVELOPMENT)
            if (incomingSection === "DEVELOPMENT") {
                const objText = String(it?.objective ?? "").trim();
                const indText = String(it?.indicator ?? "").trim();
                const t1Text = String(it?.target_1 ?? "").trim();
                const resText = String(it?.result_description ?? "").trim();

                if (Number.isFinite(incomingId) && itemMap.has(incomingId) && !matchedDbIds.has(incomingId)) {
                    matchedDbIds.add(incomingId);
                    txOps.push(
                        prisma.kpi_items.update({
                            where: { id: incomingId },
                            data: {
                                objective: objText,
                                indicator: indText,
                                target_1: t1Text,
                                result_description: resText,
                                employee_score: score
                            }
                        })
                    );
                } else if (objText || indText || t1Text || resText) {
                    txOps.push(
                        prisma.kpi_items.create({
                            data: {
                                kpi_evaluation_id: evalId,
                                objective: objText,
                                indicator: indText,
                                target_1: t1Text,
                                result_description: resText,
                                employee_score: score,
                                section: "DEVELOPMENT",
                                weight: 0
                            }
                        })
                    );
                }
                continue;
            }

            // Handle Part 1–3 (KPI, CORE_VALUE, COMPETENCY)
            // 1. Direct ID match when item ID is still current
            let targetDbItem =
                Number.isFinite(incomingId) && itemMap.has(incomingId) && !matchedDbIds.has(incomingId)
                    ? itemMap.get(incomingId)!
                    : undefined;

            // 2. Fallback reconciliation if supervisor re-saved KPI targets while employee had the self-rate form open
            if (!targetDbItem) {
                const normObj = String(it?.objective ?? "").trim().toLowerCase();
                const targetSec = incomingSection || "KPI";

                // 2a. Match by exact (section, objective)
                if (normObj) {
                    targetDbItem = existingItems.find(
                        dbIt =>
                            !matchedDbIds.has(dbIt.id) &&
                            String(dbIt.section || "KPI").toUpperCase() === targetSec &&
                            String(dbIt.objective || "").trim().toLowerCase() === normObj
                    );
                }

                // 2b. Fallback to next unmatched DB item in the same section
                if (!targetDbItem) {
                    targetDbItem = existingItems.find(
                        dbIt =>
                            !matchedDbIds.has(dbIt.id) &&
                            String(dbIt.section || "KPI").toUpperCase() === targetSec
                    );
                }
            }

            if (!targetDbItem) {
                // Supervisor removed this item after employee opened the page; skip safely without throwing P2025
                continue;
            }

            matchedDbIds.add(targetDbItem.id);

            // Only update employee self-assessment fields on Part 1–3 (never overwrite supervisor's objective/rubric)
            txOps.push(
                prisma.kpi_items.update({
                    where: { id: targetDbItem.id },
                    data: {
                        result_description: it?.result_description != null ? String(it.result_description) : "",
                        employee_score: score
                    }
                })
            );

            scoredRecords.push({
                section: String(targetDbItem.section || "KPI").toUpperCase(),
                weight: Number(targetDbItem.weight) || 0,
                score
            });
        }

        // Compute total_employee_score consistently across PROBATION / MONTHLY / ANNUAL
        const p1 = scoredRecords.filter(r => r.section === "KPI");
        const p2 = scoredRecords.filter(r => r.section === "CORE_VALUE");
        const p3 = scoredRecords.filter(r => r.section === "COMPETENCY" && r.score > 0);

        let totalEmployeeScore = 0;
        if (evaluation.category === "PROBATION" || evaluation.category === "MONTHLY") {
            totalEmployeeScore = p1.reduce((sum, r) => sum + (r.weight / 100) * r.score, 0);
        } else {
            const hasP3 = p3.length > 0;
            const w1 = 0.70;
            const w2 = hasP3 ? 0.20 : 0.30;
            const w3 = hasP3 ? 0.10 : 0;

            const s1 = p1.reduce((sum, r) => sum + (r.weight / 100) * r.score, 0);
            const s2 = p2.length > 0 ? p2.reduce((sum, r) => sum + r.score, 0) / p2.length : 0;
            const s3 = p3.length > 0 ? p3.reduce((sum, r) => sum + r.score, 0) / p3.length : 0;
            totalEmployeeScore = s1 * w1 + s2 * w2 + s3 * w3;
        }

        const safeTotalScore = Number(Math.min(5, Math.max(0, totalEmployeeScore)).toFixed(2));

        txOps.push(
            prisma.kpi_evaluations.update({
                where: { id: evalId },
                data: {
                    status: "pending_supervisor",
                    employee_comment: employee_comment != null ? String(employee_comment) : null,
                    total_employee_score: safeTotalScore,
                    updated_at: new Date()
                }
            })
        );

        // Execute all item & evaluation updates in a single pipelined batch transaction (PgBouncer-friendly)
        await prisma.$transaction(txOps);

        // Notify Primary Supervisor via LINE (non-blocking if LINE notification fails)
        try {
            const emp = await prisma.employees.findUnique({
                where: { emp_id: empId },
                select: { name: true, nickname: true, supervisor_id: true }
            });

            if (emp?.supervisor_id) {
                const supervisor = await prisma.employees.findUnique({
                    where: { emp_id: emp.supervisor_id },
                    select: { line_user_id: true }
                });

                if (supervisor?.line_user_id) {
                    await sendKpiSelfRateNotification(supervisor.line_user_id, {
                        empName: emp.nickname ? `${emp.name} (${emp.nickname})` : emp.name,
                        evaluationNo: evaluation.evaluation_no
                    });
                }
            }
        } catch (notifyErr) {
            console.warn("[API/KPI/SELF_RATE] Supervisor LINE notify warning:", notifyErr);
        }

        return NextResponse.json({ ok: true });
    } catch (e: any) {
        console.error("[API/KPI/SELF_RATE] Error:", {
            code: e?.code,
            meta: e?.meta,
            message: e?.message || String(e)
        });
        return NextResponse.json(
            {
                error: "INTERNAL_ERROR",
                message: "ไม่สามารถบันทึกผลการประเมินได้ กรุณาลองกดส่งอีกครั้ง"
            },
            { status: 500 }
        );
    }
}

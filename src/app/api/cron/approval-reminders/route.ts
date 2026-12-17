import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import {
    sendTravelClaimNotification,
    sendCommissionClaimNotification,
} from "@/utils/lineMessaging";
import { formatDateShortThai } from "@/utils/time";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const CRON_SECRET = process.env.CRON_SECRET || "hr-checkin-secret-123";
const LINE_CHANNEL_ACCESS_TOKEN = process.env.LINE_CHANNEL_ACCESS_TOKEN;

async function pushLineMessage(to: string, messages: any[]) {
    if (!LINE_CHANNEL_ACCESS_TOKEN || !to) return false;
    try {
        const res = await fetch("https://api.line.me/v2/bot/message/push", {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${LINE_CHANNEL_ACCESS_TOKEN}`,
            },
            body: JSON.stringify({ to, messages }),
        });
        return res.ok;
    } catch (e) {
        console.error("[APPROVAL REMINDER] LINE push error:", e);
        return false;
    }
}

export async function GET(req: Request) {
    const { searchParams } = new URL(req.url);
    const secret = searchParams.get("secret");

    if (secret !== CRON_SECRET) {
        return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
    }

    try {
        // Leave & OT approvals moved to HumanSoft — remind ONLY for active web modules:
        // Travel Claims, Commission Claims, Missing Check-in Refund Requests, and KPI Evaluations.
        const [travels, commissions, missingReports, kpis] = await Promise.all([
            prisma.travel_claims.findMany({
                where: { status: "pending_supervisor" },
                include: {
                    employee: {
                        select: {
                            line_user_id: true,
                            name: true,
                            supervisor: { select: { line_user_id: true, name: true } },
                        },
                    },
                },
            }),
            prisma.commission_claims.findMany({
                where: { status: "pending_supervisor" },
                include: {
                    employee: {
                        select: {
                            line_user_id: true,
                            name: true,
                            supervisor: { select: { line_user_id: true, name: true } },
                        },
                    },
                },
            }),
            prisma.missing_checkin_reports.findMany({
                where: { status: "pending_supervisor" },
                include: {
                    employee: {
                        select: {
                            name: true,
                            supervisor: { select: { line_user_id: true, name: true } },
                        },
                    },
                    supervisor: { select: { line_user_id: true, name: true } },
                },
            }),
            prisma.kpi_evaluations.findMany({
                where: { status: "pending_supervisor" },
                include: {
                    employee: {
                        select: {
                            line_user_id: true,
                            name: true,
                            supervisor: { select: { line_user_id: true, name: true } },
                        },
                    },
                },
            }),
        ]);

        let totalSent = 0;

        // 1. Travel Claims
        for (const tc of travels) {
            const supervisorLineId = tc.employee?.supervisor?.line_user_id;
            if (!supervisorLineId) continue;

            await sendTravelClaimNotification(
                {
                    id: tc.id,
                    employeeName: tc.employee.name,
                    claimType: tc.claim_type,
                    siteName: tc.site_name,
                    dateRange: formatDateShortThai(tc.date),
                    amount: `${tc.accommodation_amount} THB`,
                    status: tc.status,
                    remark: tc.remark || "",
                    reportUrl: tc.report_url,
                },
                [supervisorLineId]
            );
            totalSent++;
        }

        // 2. Commission Claims
        for (const cc of commissions) {
            const supervisorLineId = cc.employee?.supervisor?.line_user_id;
            if (!supervisorLineId) continue;

            await sendCommissionClaimNotification(
                {
                    id: cc.id,
                    employeeName: cc.employee.name,
                    customerName: cc.customer_name,
                    date: formatDateShortThai(cc.date),
                    totalAmount: cc.total_commission?.toString() || "0",
                    perPerson: cc.per_person_commission?.toString() || "0",
                    status: cc.status,
                },
                [supervisorLineId]
            );
            totalSent++;
        }

        // 3. Missing Check-in Refund Requests (คำร้องขอเงินคืน ลงเวลาไม่ครบ)
        for (const mcr of missingReports) {
            const supervisorLineId =
                mcr.supervisor?.line_user_id || mcr.employee?.supervisor?.line_user_id;
            if (!supervisorLineId) continue;

            const flexContent = {
                type: "bubble",
                header: {
                    type: "box",
                    layout: "vertical",
                    backgroundColor: "#fef2f2",
                    contents: [
                        {
                            type: "text",
                            text: "แจ้งเตือน: คำร้องขอเงินคืน (ลงเวลาไม่ครบ)",
                            weight: "bold",
                            color: "#991b1b",
                            size: "sm",
                        },
                    ],
                },
                body: {
                    type: "box",
                    layout: "vertical",
                    spacing: "sm",
                    contents: [
                        { type: "text", text: `เลขที่: ${mcr.doc_no}`, size: "xs", color: "#6b7280" },
                        { type: "text", text: `พนักงาน: ${mcr.employee?.name || mcr.emp_id}`, size: "sm", weight: "bold" },
                        { type: "text", text: "รอการตรวจสอบและอนุมัติจากหัวหน้างาน", size: "xs", color: "#6b7280" },
                    ],
                },
                footer: {
                    type: "box",
                    layout: "vertical",
                    contents: [
                        {
                            type: "button",
                            action: {
                                type: "uri",
                                label: "ไปหน้าอนุมัติคำร้อง",
                                uri: "https://hr-checkin-web.vercel.app/team/missing-checkin-reports",
                            },
                            style: "primary",
                            color: "#991b1b",
                        },
                    ],
                },
            };

            await pushLineMessage(supervisorLineId, [
                { type: "flex", altText: "แจ้งเตือนอนุมัติคำร้องขอเงินคืน", contents: flexContent },
            ]);
            totalSent++;
        }

        // 4. KPI Evaluations
        for (const kpi of kpis) {
            const supervisorLineId = kpi.employee?.supervisor?.line_user_id;
            if (!supervisorLineId) continue;

            const flexContent = {
                type: "bubble",
                header: {
                    type: "box",
                    layout: "vertical",
                    backgroundColor: "#fef2f2",
                    contents: [
                        {
                            type: "text",
                            text: "แจ้งเตือน: การประเมิน KPI",
                            weight: "bold",
                            color: "#991b1b",
                        },
                    ],
                },
                body: {
                    type: "box",
                    layout: "vertical",
                    spacing: "md",
                    contents: [
                        { type: "text", text: `พนักงาน: ${kpi.employee.name}`, size: "sm", weight: "bold" },
                        { type: "text", text: "รอกระบวนการประเมินจากคุณ", size: "xs", color: "#6b7280" },
                    ],
                },
                footer: {
                    type: "box",
                    layout: "vertical",
                    contents: [
                        {
                            type: "button",
                            action: {
                                type: "uri",
                                label: "ไปหน้าประเมิน",
                                uri: `https://hr-checkin-web.vercel.app/team/kpi/evaluate/${kpi.id}`,
                            },
                            style: "primary",
                            color: "#991b1b",
                        },
                    ],
                },
            };

            await pushLineMessage(supervisorLineId, [
                { type: "flex", altText: "แจ้งเตือนประเมิน KPI", contents: flexContent },
            ]);
            totalSent++;
        }

        return NextResponse.json({
            ok: true,
            remindersSent: totalSent,
        });
    } catch (error: any) {
        console.error("[APPROVAL REMINDER] Fatal error:", error);
        return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
    }
}

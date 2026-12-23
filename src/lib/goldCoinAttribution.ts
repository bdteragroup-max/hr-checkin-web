import { prisma } from "@/lib/prisma";

export type GoldSourceCategory = "SALES" | "ACTIVITY" | "EXCHANGE" | "MANUAL";

export interface GoldRedemptionSourceItem {
    ledger_id: number;
    used_coins: number;
    lot_coins: number;
    category: GoldSourceCategory;
    category_label: string;
    activity_name: string;
    summary: string;
    raw_description: string | null;
    quotation_number: string | null;
    job_number: string | null;
    customer_name: string | null;
    deal_role: string | null;
    deal_value: number | null;
    earned_at: string;
    was_reclaimed_later?: boolean;
}

export interface GoldRedemptionAttribution {
    gold_spent: number;
    is_refunded: boolean;
    sales_coins: number;
    activity_coins: number;
    exchange_coins: number;
    manual_coins: number;
    unmatched_coins: number;
    sources: GoldRedemptionSourceItem[];
}

export interface GoldLotAllocationRecord {
    redemption_id: number;
    reward_name: string;
    redeemed_at: string;
    status: string;
    used_coins: number;
}

export interface GoldEarningLotDetail {
    ledger_id: number;
    earned_at: string;
    transaction_type: string;
    source_key: string | null;
    raw_description: string | null;
    category: GoldSourceCategory;
    category_label: string;
    activity_name: string;
    summary: string;
    quotation_number: string | null;
    job_number: string | null;
    customer_name: string | null;
    deal_role: string | null;
    deal_value: number | null;
    original_coins: number;
    reclaimed_coins: number;
    reclaim_reason: string | null;
    net_valid_coins: number;
    used_coins: number;
    remaining_coins: number;
    allocations: GoldLotAllocationRecord[];
}

export interface EmployeeGoldHistoryResult {
    emp_id: string;
    employee_name: string;
    current_balance: number;
    total_original_earned: number;
    total_reclaimed: number;
    total_net_earned: number;
    total_redeemed_active: number;
    lots: GoldEarningLotDetail[];
    attributions_by_redemption: Record<number, GoldRedemptionAttribution>;
}

interface QuotationLookupInfo {
    id: string;
    quotationNumber: string | null;
    subject: string | null;
    amount: number | null;
    companyName: string | null;
    jobNumber: string | null;
    customerName: string | null;
}

const TIER_PREFIX_LABELS: Record<string, string> = {
    accounting_tier: "ผลงานฝ่ายบัญชี (Accounting Milestone)",
    purchasing_tier: "ผลงานฝ่ายจัดซื้อ (SLA ใบสั่งซื้อ PO)",
    bd_tier: "ผลงานฝ่ายพัฒนาธุรกิจ (BD Milestone)",
    service_tier: "ผลงานฝ่ายบริการ (Service Jobs)",
    marketing_manager_tier: "ผลงานผู้จัดการการตลาด (Marketing Leads)",
    warehouse_tier: "ผลงานคลังสินค้า (Warehouse Milestone)",
    logistics_manager_tier: "ผลงานผู้จัดการขนส่ง (Logistics SLA)",
    project_admin_tier: "ผลงานแอดมินโปรเจค (Project Admin)",
};

function formatDateDMYThai(d: Date | string): string {
    const dt = d instanceof Date ? d : new Date(d);
    if (isNaN(dt.getTime())) return "-";
    const parts = new Intl.DateTimeFormat("en-CA", {
        timeZone: "Asia/Bangkok",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
    }).formatToParts(dt);
    const y = Number(parts.find((p) => p.type === "year")?.value || dt.getFullYear());
    const m = parts.find((p) => p.type === "month")?.value || "01";
    const day = parts.find((p) => p.type === "day")?.value || "01";
    return `${day}/${m}/${y + 543}`;
}

function formatYearMonthThai(ym: string): string {
    const [y, m] = ym.split("-").map(Number);
    if (!y || !m) return ym;
    return `${String(m).padStart(2, "0")}/${y + 543}`;
}

function extractGoldCostFromRedemption(r: any): number {
    if (Array.isArray(r.costs) && r.costs.length > 0) {
        return r.costs
            .filter((c: any) => String(c?.coin_type || "").toUpperCase() === "GOLD")
            .reduce((s: number, c: any) => s + (Number(c?.amount) || 0), 0);
    }
    if (Array.isArray(r.reward?.costs) && r.reward.costs.length > 0) {
        const qty = Number(r.quantity) || 1;
        return r.reward.costs
            .filter((c: any) => String(c?.coin_type || "").toUpperCase() === "GOLD")
            .reduce((s: number, c: any) => s + (Number(c?.amount) || 0) * qty, 0);
    }
    const ct = String(r.coin_type_id || r.reward?.required_coin_type || "").toUpperCase();
    if (ct === "GOLD") {
        return Number(r.points_spent || r.reward?.required_coins || 0);
    }
    return 0;
}

function parseDealKey(sourceKey: string | null | undefined): { dealId: string; role: string } | null {
    if (!sourceKey) return null;
    if (sourceKey.startsWith("deal_closed:")) {
        const parts = sourceKey.split(":");
        return { dealId: parts[1] || "", role: parts[2] || "sales" };
    }
    if (sourceKey.startsWith("reclaim_deal_closed:")) {
        const parts = sourceKey.split(":");
        return { dealId: parts[1] || "", role: parts[2] || "sales" };
    }
    return null;
}

function classifyGoldEarningLedger(
    ledger: any,
    quoteMap: Map<string, QuotationLookupInfo>
): {
    category: GoldSourceCategory;
    category_label: string;
    activity_name: string;
    summary: string;
    quotation_number: string | null;
    job_number: string | null;
    customer_name: string | null;
    deal_role: string | null;
    deal_value: number | null;
} {
    const sk = String(ledger.source_key || "").trim();
    const desc = String(ledger.description || "").trim();
    const txType = String(ledger.transaction_type || "").toUpperCase();

    // 1. Sales / Deal Closed
    if (sk.startsWith("deal_closed:")) {
        const parsed = parseDealKey(sk);
        const qInfo = parsed?.dealId ? quoteMap.get(parsed.dealId) : undefined;
        const role = parsed?.role || "sales";
        const roleThai = role === "manager" ? "ลูกทีมปิดการขาย" : "ปิดการขาย";

        const jbInDesc = desc.match(/JB\d{2}-\d+/i)?.[0] || null;
        const qtInDesc = desc.match(/QT[\w.-]+/i)?.[0] || null;
        const valMatch = desc.match(/(?:value|ยอดขาย)\s*([\d,]+(?:\.\d+)?)/i);
        const parsedVal = valMatch ? Number(valMatch[1].replace(/,/g, "")) : null;

        const jobNumber = qInfo?.jobNumber || jbInDesc;
        const quotationNumber = qInfo?.quotationNumber || qtInDesc;
        const customerName = qInfo?.customerName || qInfo?.companyName || null;
        const dealValue = Number.isFinite(parsedVal) && parsedVal !== null ? parsedVal : (qInfo?.amount ?? null);

        const refParts = [jobNumber, quotationNumber].filter(Boolean);
        const refText = refParts.length > 0 ? refParts.join(" / ") : null;

        const detailSegments: string[] = [roleThai];
        if (refText) detailSegments.push(refText);
        if (customerName) detailSegments.push(customerName);
        if (dealValue && dealValue > 0) {
            detailSegments.push(`ยอด ${dealValue.toLocaleString("th-TH", { maximumFractionDigits: 2 })} บาท`);
        } else if (!refText && desc) {
            detailSegments.push(desc);
        }

        return {
            category: "SALES",
            category_label: "การขาย",
            activity_name: roleThai,
            summary: detailSegments.join(" · "),
            quotation_number: quotationNumber,
            job_number: jobNumber,
            customer_name: customerName,
            deal_role: role,
            deal_value: dealValue,
        };
    }

    // 2. Exchange from Silver
    if (txType === "EXCHANGE" || /exchanged?\s+from/i.test(desc)) {
        return {
            category: "EXCHANGE",
            category_label: "แลกจากเหรียญเงิน",
            activity_name: "แลกเปลี่ยนเหรียญ",
            summary: desc ? `แลกจากเหรียญเงิน (${desc})` : "แลกจากเหรียญเงิน (10 Silver → 1 Gold)",
            quotation_number: null,
            job_number: null,
            customer_name: null,
            deal_role: null,
            deal_value: null,
        };
    }

    // 3. Telesale Daily Call Target
    if (sk.startsWith("telesale_60_calls:") || sk.startsWith("telesale_100_calls:")) {
        const is100 = sk.startsWith("telesale_100_calls:");
        const parts = sk.split(":");
        const datePart = parts[1] && /^\d{4}-\d{2}-\d{2}$/.test(parts[1]) ? formatDateDMYThai(parts[1]) : null;
        const targetCalls = is100 ? "100 สาย" : "60 สาย";
        return {
            category: "ACTIVITY",
            category_label: "กิจกรรม/ผลงาน",
            activity_name: `Telesale โทรครบ ${targetCalls}`,
            summary: datePart ? `Telesale โทรครบ ${targetCalls} (วันที่ ${datePart})` : (desc || `Telesale โทรครบ ${targetCalls}`),
            quotation_number: null,
            job_number: null,
            customer_name: null,
            deal_role: null,
            deal_value: null,
        };
    }

    // 4. Department Monthly Tier Milestones
    const prefix = sk.includes(":") ? sk.split(":")[0] : sk;
    if (prefix && TIER_PREFIX_LABELS[prefix]) {
        const parts = sk.split(":");
        const ymPart = parts.find((p) => /^\d{4}-\d{2}$/.test(p));
        const tierPart = parts.length >= 4 ? parts[parts.length - 1] : null;
        const baseTitle = TIER_PREFIX_LABELS[prefix];
        const meta: string[] = [];
        if (ymPart) meta.push(`เดือน ${formatYearMonthThai(ymPart)}`);
        if (tierPart && /^\d+$/.test(tierPart)) meta.push(`ระดับ ${tierPart}`);
        const metaStr = meta.length > 0 ? ` (${meta.join(" · ")})` : "";
        return {
            category: "ACTIVITY",
            category_label: "กิจกรรม/ผลงาน",
            activity_name: baseTitle,
            summary: desc ? `${baseTitle}${metaStr} — ${desc}` : `${baseTitle}${metaStr}`,
            quotation_number: null,
            job_number: null,
            customer_name: null,
            deal_role: null,
            deal_value: null,
        };
    }

    // 5. Received via Peer Transfer
    if (txType === "TRANSFER") {
        if (desc.includes("[ที่มาเดิม: [การขาย]")) {
            return {
                category: "SALES",
                category_label: "การขาย (รับโอน)",
                activity_name: "รับโอนเหรียญทอง (ที่มาจากการขาย)",
                summary: desc,
                quotation_number: desc.match(/QT[\w.-]+/i)?.[0] || null,
                job_number: desc.match(/JB\d{2}-\d+/i)?.[0] || null,
                customer_name: null,
                deal_role: null,
                deal_value: null,
            };
        }
        if (desc.includes("[ที่มาเดิม: [แลกจากเหรียญเงิน]")) {
            return {
                category: "EXCHANGE",
                category_label: "แลกจากเหรียญเงิน (รับโอน)",
                activity_name: "รับโอนเหรียญทอง (ที่มาจากแลกเหรียญเงิน)",
                summary: desc,
                quotation_number: null,
                job_number: null,
                customer_name: null,
                deal_role: null,
                deal_value: null,
            };
        }
        if (desc.includes("[ที่มาเดิม: [มอบพิเศษ")) {
            return {
                category: "MANUAL",
                category_label: "มอบพิเศษ (รับโอน)",
                activity_name: "รับโอนเหรียญทอง (ที่มาจากมอบพิเศษ)",
                summary: desc,
                quotation_number: null,
                job_number: null,
                customer_name: null,
                deal_role: null,
                deal_value: null,
            };
        }
        return {
            category: "ACTIVITY",
            category_label: "รับโอนจากพนักงาน",
            activity_name: "รับโอนเหรียญทอง",
            summary: desc || "รับโอนเหรียญทองจากเพื่อนร่วมงาน",
            quotation_number: null,
            job_number: null,
            customer_name: null,
            deal_role: null,
            deal_value: null,
        };
    }

    // 6. Manual Award
    if (txType === "MANUAL_AWARD") {
        return {
            category: "MANUAL",
            category_label: "มอบพิเศษ",
            activity_name: "แอดมินมอบเหรียญพิเศษ",
            summary: desc || "มอบเหรียญทองพิเศษโดยผู้ดูแลระบบ",
            quotation_number: null,
            job_number: null,
            customer_name: null,
            deal_role: null,
            deal_value: null,
        };
    }

    // 6. Other Activity / Event / Milestone
    return {
        category: "ACTIVITY",
        category_label: "กิจกรรม/ผลงาน",
        activity_name: "ผลงาน/กิจกรรม",
        summary: desc || sk || "ได้รับเหรียญทองจากกิจกรรม/ผลงาน",
        quotation_number: null,
        job_number: null,
        customer_name: null,
        deal_role: null,
        deal_value: null,
    };
}

/**
 * Batch-computes FIFO Gold Coin attribution and full Gold Coin history for a set of employees.
 */
export async function computeGoldAttributionForEmployees(
    empIds: string[]
): Promise<Map<string, EmployeeGoldHistoryResult>> {
    const uniqueEmpIds = Array.from(new Set(empIds.filter(Boolean)));
    const resultMap = new Map<string, EmployeeGoldHistoryResult>();
    if (uniqueEmpIds.length === 0) return resultMap;

    const [employees, goldBalances, goldLedgers, allRedemptions] = await Promise.all([
        prisma.employees.findMany({
            where: { emp_id: { in: uniqueEmpIds } },
            select: { emp_id: true, name: true, nickname: true },
        }),
        prisma.employee_coins.findMany({
            where: { emp_id: { in: uniqueEmpIds }, coin_type_id: "GOLD" },
            select: { emp_id: true, balance: true, updated_at: true },
        }),
        prisma.coin_ledgers.findMany({
            where: { emp_id: { in: uniqueEmpIds }, coin_type_id: "GOLD" },
            orderBy: [{ created_at: "asc" }, { id: "asc" }],
        }),
        prisma.reward_redemptions.findMany({
            where: { emp_id: { in: uniqueEmpIds } },
            orderBy: [{ redeemed_at: "asc" }, { id: "asc" }],
            include: {
                reward: {
                    select: {
                        name: true,
                        required_coins: true,
                        required_coin_type: true,
                        costs: true,
                    },
                },
            },
        }),
    ]);

    // Collect all deal/quotation IDs from deal_closed:* or reclaim_deal_closed:*
    const dealIds = new Set<string>();
    for (const l of goldLedgers) {
        const parsed = parseDealKey(l.source_key);
        if (parsed?.dealId) dealIds.add(parsed.dealId);
    }

    const quoteMap = new Map<string, QuotationLookupInfo>();
    if (dealIds.size > 0) {
        try {
            const quotations = await prisma.quotation.findMany({
                where: { id: { in: Array.from(dealIds) } },
                select: {
                    id: true,
                    quotationNumber: true,
                    subject: true,
                    actualClosingAmount: true,
                    totalAmountBeforeVat: true,
                    Company: { select: { companyName: true } },
                    jobs: {
                        select: { jobNumber: true, customerName: true },
                        orderBy: { createdAt: "desc" },
                        take: 1,
                    },
                },
            });
            for (const q of quotations) {
                quoteMap.set(q.id, {
                    id: q.id,
                    quotationNumber: q.quotationNumber || null,
                    subject: q.subject || null,
                    amount: q.actualClosingAmount ?? q.totalAmountBeforeVat ?? null,
                    companyName: q.Company?.companyName || null,
                    jobNumber: q.jobs?.[0]?.jobNumber || null,
                    customerName: q.jobs?.[0]?.customerName || null,
                });
            }
        } catch (err) {
            console.error("[goldCoinAttribution] Quotation lookup warning:", err);
        }
    }

    const empMap = new Map(
        employees.map((e) => [
            e.emp_id,
            e.nickname && !e.name.includes(`(${e.nickname})`) ? `${e.name} (${e.nickname})` : e.name,
        ])
    );
    const balMap = new Map(goldBalances.map((b) => [b.emp_id, b.balance]));
    const balUpdatedMap = new Map(goldBalances.map((b) => [b.emp_id, b.updated_at]));

    for (const empId of uniqueEmpIds) {
        const empLedgers = goldLedgers.filter((l) => l.emp_id === empId);
        const empRedemptions = allRedemptions.filter((r) => r.emp_id === empId);

        // 1. Build positive earning lots (excluding REFUND which simply reverses a rejected/cancelled REDEEM)
        const lots: GoldEarningLotDetail[] = [];
        const dealKeyToLot = new Map<string, GoldEarningLotDetail>();

        for (const l of empLedgers) {
            const txType = String(l.transaction_type || "").toUpperCase();
            if (l.amount > 0 && txType !== "REFUND") {
                const info = classifyGoldEarningLedger(l, quoteMap);
                const lot: GoldEarningLotDetail = {
                    ledger_id: l.id,
                    earned_at: l.created_at.toISOString(),
                    transaction_type: l.transaction_type,
                    source_key: l.source_key || null,
                    raw_description: l.description || null,
                    category: info.category,
                    category_label: info.category_label,
                    activity_name: info.activity_name,
                    summary: info.summary,
                    quotation_number: info.quotation_number,
                    job_number: info.job_number,
                    customer_name: info.customer_name,
                    deal_role: info.deal_role,
                    deal_value: info.deal_value,
                    original_coins: l.amount,
                    reclaimed_coins: 0,
                    reclaim_reason: null,
                    net_valid_coins: l.amount,
                    used_coins: 0,
                    remaining_coins: l.amount,
                    allocations: [],
                };
                lots.push(lot);

                const parsed = parseDealKey(l.source_key);
                if (parsed?.dealId) {
                    dealKeyToLot.set(`${parsed.dealId}:${parsed.role}`, lot);
                }
            }
        }

        // 2. Apply non-REDEEM deductions (e.g. reclaim_deal_closed:<dealId>:<role>, RECLAIM_INACTIVE, or outgoing TRANSFER)
        const unmatchedDeductions: { amount: number; reason: string }[] = [];
        for (const l of empLedgers) {
            const txType = String(l.transaction_type || "").toUpperCase();
            if (l.amount < 0 && txType !== "REDEEM") {
                const deductAmt = Math.abs(l.amount);
                const parsed = parseDealKey(l.source_key);
                const matchedLot = parsed?.dealId ? dealKeyToLot.get(`${parsed.dealId}:${parsed.role}`) : undefined;
                const defaultReason =
                    txType === "TRANSFER"
                        ? (l.description || "โอนเหรียญทองให้เพื่อนร่วมงาน")
                        : (l.description || "หักปรับปรุงยอดเหรียญ");

                if (matchedLot && matchedLot.net_valid_coins > 0) {
                    const take = Math.min(deductAmt, matchedLot.net_valid_coins);
                    matchedLot.reclaimed_coins += take;
                    matchedLot.net_valid_coins -= take;
                    matchedLot.remaining_coins -= take;
                    matchedLot.reclaim_reason = l.description || "ถูกดึงเหรียญคืน";
                    const leftover = deductAmt - take;
                    if (leftover > 0) unmatchedDeductions.push({ amount: leftover, reason: defaultReason });
                } else {
                    unmatchedDeductions.push({ amount: deductAmt, reason: defaultReason });
                }
            }
        }

        // Apply any generic unmatched deductions (including outgoing Gold transfers) against oldest remaining lots (FIFO)
        for (const ded of unmatchedDeductions) {
            let rem = ded.amount;
            for (const lot of lots) {
                if (rem <= 0) break;
                if (lot.remaining_coins <= 0) continue;
                const take = Math.min(rem, lot.remaining_coins);
                lot.reclaimed_coins += take;
                lot.net_valid_coins -= take;
                lot.remaining_coins -= take;
                lot.reclaim_reason = lot.reclaim_reason ? `${lot.reclaim_reason}; ${ded.reason}` : ded.reason;
                rem -= take;
            }
        }

        // 2.5 Reconcile any legacy pre-ledger opening Gold balance (e.g. July 2026 manual DB grants without ledger row)
        const currentBal = balMap.get(empId) ?? 0;
        const activeRedeemedSum = empRedemptions
            .filter((r) => {
                const st = String(r.status || "").toLowerCase();
                return st !== "rejected" && st !== "cancelled";
            })
            .reduce((s, r) => s + extractGoldCostFromRedemption(r), 0);
        const currentLotsNetSum = lots.reduce((s, l) => s + l.net_valid_coins, 0);
        const unrecordedOpening = currentBal + activeRedeemedSum - currentLotsNetSum;

        if (unrecordedOpening > 0) {
            const fallbackDate =
                balUpdatedMap.get(empId)?.toISOString() ||
                (lots[0]?.earned_at ?? new Date("2026-07-01T00:00:00.000Z").toISOString());
            lots.unshift({
                ledger_id: -1,
                earned_at: fallbackDate,
                transaction_type: "MANUAL_AWARD",
                source_key: "opening_balance",
                raw_description: "ยอดเหรียญทองตั้งต้นในระบบ (บันทึกโดยตรงก่อนระบบประวัติ Ledger)",
                category: "MANUAL",
                category_label: "มอบพิเศษ/ยอดตั้งต้น",
                activity_name: "ยอดเหรียญทองตั้งต้นในระบบ",
                summary: "ยอดเหรียญทองตั้งต้น/มอบพิเศษในระบบ (บันทึกก่อนระบบประวัติ Ledger)",
                quotation_number: null,
                job_number: null,
                customer_name: null,
                deal_role: null,
                deal_value: null,
                original_coins: unrecordedOpening,
                reclaimed_coins: 0,
                reclaim_reason: null,
                net_valid_coins: unrecordedOpening,
                used_coins: 0,
                remaining_coins: unrecordedOpening,
                allocations: [],
            });
            // Keep chronological sorting by earned_at
            lots.sort((a, b) => new Date(a.earned_at).getTime() - new Date(b.earned_at).getTime());
        }

        // 3. Allocate active/fulfilled redemptions via chronological FIFO
        const attributionsByRedemption: Record<number, GoldRedemptionAttribution> = {};

        for (const r of empRedemptions) {
            const goldCost = extractGoldCostFromRedemption(r);
            if (goldCost <= 0) continue;

            const statusLower = String(r.status || "").toLowerCase();
            const isRefunded = statusLower === "rejected" || statusLower === "cancelled";

            if (isRefunded) {
                // Do NOT consume live coins for rejected/cancelled redemptions,
                // but build a historical point-in-time preview of lots earned up to redeemed_at
                let previewNeeded = goldCost;
                const previewSources: GoldRedemptionSourceItem[] = [];
                let salesCoins = 0;
                let activityCoins = 0;
                let exchangeCoins = 0;
                let manualCoins = 0;

                const redeemedTime = new Date(r.redeemed_at).getTime();
                for (const lot of lots) {
                    if (previewNeeded <= 0) break;
                    if (new Date(lot.earned_at).getTime() > redeemedTime + 5000) continue;
                    const take = Math.min(previewNeeded, lot.original_coins);
                    if (take <= 0) continue;
                    previewNeeded -= take;

                    if (lot.category === "SALES") salesCoins += take;
                    else if (lot.category === "ACTIVITY") activityCoins += take;
                    else if (lot.category === "EXCHANGE") exchangeCoins += take;
                    else manualCoins += take;

                    previewSources.push({
                        ledger_id: lot.ledger_id,
                        used_coins: take,
                        lot_coins: lot.original_coins,
                        category: lot.category,
                        category_label: lot.category_label,
                        activity_name: lot.activity_name,
                        summary:
                            lot.reclaimed_coins > 0
                                ? `${lot.summary} [ถูกดึงคืนภายหลัง]`
                                : lot.summary,
                        raw_description: lot.raw_description,
                        quotation_number: lot.quotation_number,
                        job_number: lot.job_number,
                        customer_name: lot.customer_name,
                        deal_role: lot.deal_role,
                        deal_value: lot.deal_value,
                        earned_at: lot.earned_at,
                        was_reclaimed_later: lot.reclaimed_coins > 0,
                    });
                }

                attributionsByRedemption[r.id] = {
                    gold_spent: goldCost,
                    is_refunded: true,
                    sales_coins: salesCoins,
                    activity_coins: activityCoins,
                    exchange_coins: exchangeCoins,
                    manual_coins: manualCoins,
                    unmatched_coins: previewNeeded,
                    sources: previewSources,
                };
                continue;
            }

            // Active (pending or fulfilled) redemption -> consume FIFO from valid remaining lots
            let needed = goldCost;
            const sources: GoldRedemptionSourceItem[] = [];
            let salesCoins = 0;
            let activityCoins = 0;
            let exchangeCoins = 0;
            let manualCoins = 0;

            for (const lot of lots) {
                if (needed <= 0) break;
                if (lot.remaining_coins <= 0) continue;

                const take = Math.min(needed, lot.remaining_coins);
                lot.remaining_coins -= take;
                lot.used_coins += take;
                needed -= take;

                lot.allocations.push({
                    redemption_id: r.id,
                    reward_name: r.reward?.name || `Reward #${r.reward_id}`,
                    redeemed_at: r.redeemed_at.toISOString(),
                    status: r.status,
                    used_coins: take,
                });

                if (lot.category === "SALES") salesCoins += take;
                else if (lot.category === "ACTIVITY") activityCoins += take;
                else if (lot.category === "EXCHANGE") exchangeCoins += take;
                else manualCoins += take;

                sources.push({
                    ledger_id: lot.ledger_id,
                    used_coins: take,
                    lot_coins: lot.net_valid_coins,
                    category: lot.category,
                    category_label: lot.category_label,
                    activity_name: lot.activity_name,
                    summary: lot.summary,
                    raw_description: lot.raw_description,
                    quotation_number: lot.quotation_number,
                    job_number: lot.job_number,
                    customer_name: lot.customer_name,
                    deal_role: lot.deal_role,
                    deal_value: lot.deal_value,
                    earned_at: lot.earned_at,
                });
            }

            attributionsByRedemption[r.id] = {
                gold_spent: goldCost,
                is_refunded: false,
                sales_coins: salesCoins,
                activity_coins: activityCoins,
                exchange_coins: exchangeCoins,
                manual_coins: manualCoins,
                unmatched_coins: needed,
                sources,
            };
        }

        const totalOriginal = lots.reduce((s, l) => s + l.original_coins, 0);
        const totalReclaimed = lots.reduce((s, l) => s + l.reclaimed_coins, 0);
        const totalNet = lots.reduce((s, l) => s + l.net_valid_coins, 0);
        const totalUsed = lots.reduce((s, l) => s + l.used_coins, 0);

        resultMap.set(empId, {
            emp_id: empId,
            employee_name: empMap.get(empId) || empId,
            current_balance: balMap.get(empId) ?? 0,
            total_original_earned: totalOriginal,
            total_reclaimed: totalReclaimed,
            total_net_earned: totalNet,
            total_redeemed_active: totalUsed,
            lots,
            attributions_by_redemption: attributionsByRedemption,
        });
    }

    return resultMap;
}

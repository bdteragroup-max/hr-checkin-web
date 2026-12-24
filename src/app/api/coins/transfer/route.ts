import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { verifyToken } from "@/lib/jwt";
import { cookies } from "next/headers";
import { computeGoldAttributionForEmployees } from "@/lib/goldCoinAttribution";

const TRANSFERABLE_COINS: Record<string, string> = {
    BRONZE: "Bronze Coin",
    SILVER: "Silver Coin",
    GOLD: "Gold Medal",
    TASK: "Task Coin",
    EVENT: "Event Coin",
};

async function requireEmployee() {
    const token = (await cookies()).get("token")?.value;
    if (!token) return { error: NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 }) };
    try {
        const payload = verifyToken(token) as { emp_id: string };
        const emp = await prisma.employees.findUnique({ where: { emp_id: payload.emp_id } });
        if (!emp || !emp.is_active) return { error: NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 }) };
        return { emp };
    } catch {
        return { error: NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 }) };
    }
}

export async function POST(request: Request) {
    const auth = await requireEmployee();
    if ("error" in auth) return auth.error;

    try {
        const body = await request.json();
        const coinTypeId =
            typeof body.coin_type_id === "string" && body.coin_type_id.trim()
                ? body.coin_type_id.trim().toUpperCase()
                : "BRONZE";
        const rawReceiverId = typeof body.receiver_emp_id === "string" ? body.receiver_emp_id.trim().toUpperCase() : "";
        const amount = Number(body.amount);
        const message = typeof body.message === "string" ? body.message.trim() : "";

        if (coinTypeId === "KPI") {
            return NextResponse.json({ error: "ไม่อนุญาตให้โอนเหรียญ KPI" }, { status: 400 });
        }

        const coinLabel = TRANSFERABLE_COINS[coinTypeId];
        if (!coinLabel) {
            return NextResponse.json({ error: "ประเภทเหรียญที่เลือกไม่สามารถโอนได้" }, { status: 400 });
        }

        // Validation
        if (!rawReceiverId || !Number.isFinite(amount) || !Number.isInteger(amount) || amount <= 0) {
            return NextResponse.json({ error: "ข้อมูลการโอนเหรียญไม่ถูกต้อง กรุณาระบุรหัสผู้รับและจำนวนเหรียญเป็นจำนวนเต็มบวก" }, { status: 400 });
        }

        if (auth.emp.emp_id.toUpperCase() === rawReceiverId) {
            return NextResponse.json({ error: "ไม่สามารถโอนเหรียญให้ตัวเองได้" }, { status: 400 });
        }

        // If transferring GOLD, capture FIFO origin summary from sender so redemption approvals preserve provenance
        let goldOriginSuffix = "";
        if (coinTypeId === "GOLD") {
            try {
                const attrMap = await computeGoldAttributionForEmployees([auth.emp.emp_id]);
                const senderHist = attrMap.get(auth.emp.emp_id);
                if (senderHist) {
                    let rem = amount;
                    const parts: string[] = [];
                    let dominantCategoryLabel = "";
                    for (const lot of senderHist.lots) {
                        if (rem <= 0) break;
                        if (lot.remaining_coins <= 0) continue;
                        const take = Math.min(rem, lot.remaining_coins);
                        rem -= take;
                        const cleanCat = lot.category_label.replace(/\s*\(รับโอน\)\s*/g, "");
                        if (!dominantCategoryLabel) dominantCategoryLabel = cleanCat;
                        const cleanSummary = lot.summary.replace(/\s*\[ที่มาเดิม:.*\]$/, "");
                        parts.push(take > 1 ? `${cleanSummary} (${take} เหรียญ)` : cleanSummary);
                    }
                    if (parts.length > 0) {
                        goldOriginSuffix = ` [ที่มาเดิม: ${dominantCategoryLabel} — ${parts.join("; ")}]`;
                    }
                }
            } catch (e) {
                console.warn("[transfer] Gold origin lookup skipped:", e);
            }
        }

        // Perform transactional transfer (unlimited amount & unlimited rounds up to sender's coin balance)
        const result = await prisma.$transaction(async (tx) => {
            // 1. Check if receiver exists
            const receiver = await tx.employees.findUnique({
                where: { emp_id: rawReceiverId },
            });
            if (!receiver || !receiver.is_active) {
                throw new Error("ไม่พบรหัสพนักงานผู้รับ หรือพนักงานไม่ได้อยู่ในสถานะทำงาน");
            }

            // 2. Check sender's coin balance
            const senderCoin = await tx.employee_coins.findUnique({
                where: {
                    emp_id_coin_type_id: {
                        emp_id: auth.emp.emp_id,
                        coin_type_id: coinTypeId,
                    },
                },
            });
            if (!senderCoin || senderCoin.balance < amount) {
                throw new Error(`เหรียญ ${coinLabel} ของคุณไม่เพียงพอ (คงเหลือ ${senderCoin?.balance ?? 0} เหรียญ)`);
            }

            // 3. Deduct sender coins
            await tx.employee_coins.update({
                where: { id: senderCoin.id },
                data: { balance: { decrement: amount }, updated_at: new Date() },
            });

            // 4. Increment receiver coins
            const receiverCoin = await tx.employee_coins.findUnique({
                where: { emp_id_coin_type_id: { emp_id: receiver.emp_id, coin_type_id: coinTypeId } },
            });

            if (receiverCoin) {
                await tx.employee_coins.update({
                    where: { id: receiverCoin.id },
                    data: { balance: { increment: amount }, updated_at: new Date() },
                });
            } else {
                await tx.employee_coins.create({
                    data: {
                        emp_id: receiver.emp_id,
                        coin_type_id: coinTypeId,
                        balance: amount,
                    },
                });
            }

            // 5. Ledger entries (Sender & Receiver)
            const msgPart = message ? ` (${message})` : "";
            await tx.coin_ledgers.create({
                data: {
                    emp_id: auth.emp.emp_id,
                    coin_type_id: coinTypeId,
                    amount: -amount,
                    transaction_type: "TRANSFER",
                    description: `โอนให้ ${receiver.name} (${receiver.emp_id})${msgPart}`,
                },
            });

            await tx.coin_ledgers.create({
                data: {
                    emp_id: receiver.emp_id,
                    coin_type_id: coinTypeId,
                    amount: amount,
                    transaction_type: "TRANSFER",
                    description: `รับโอนจาก ${auth.emp.name} (${auth.emp.emp_id})${msgPart}${goldOriginSuffix}`,
                },
            });

            // 6. Record in coin_transfers table
            const storedMessage = coinTypeId === "BRONZE" ? message : `[${coinTypeId}]${message ? ` ${message}` : ""}`;
            const transferRecord = await tx.coin_transfers.create({
                data: {
                    sender_emp_id: auth.emp.emp_id,
                    receiver_emp_id: receiver.emp_id,
                    amount,
                    message: storedMessage,
                },
            });

            return transferRecord;
        });

        return NextResponse.json({ ok: true, data: result });
    } catch (error: any) {
        const msg = error?.message || "";
        const isValidation = Boolean(
            msg.includes("ไม่เพียงพอ") ||
            msg.includes("ไม่พบรหัสพนักงาน") ||
            msg.includes("ไม่สามารถโอน") ||
            msg.includes("ไม่อนุญาต") ||
            msg.includes("Insufficient") ||
            msg.includes("not found")
        );

        if (!isValidation) {
            console.error("Coin Transfer Error:", error);
        } else {
            console.warn(`Coin Transfer Validation: ${msg}`);
        }

        return NextResponse.json(
            { error: msg || "เกิดข้อผิดพลาดในการโอนเหรียญ" },
            { status: isValidation ? 400 : 500 }
        );
    }
}

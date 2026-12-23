import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { verifyToken } from "@/lib/jwt";
import { cookies } from "next/headers";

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
        const rawReceiverId = typeof body.receiver_emp_id === "string" ? body.receiver_emp_id.trim().toUpperCase() : "";
        const amount = Number(body.amount);
        const message = typeof body.message === "string" ? body.message.trim() : "";

        // Validation
        if (!rawReceiverId || !Number.isFinite(amount) || !Number.isInteger(amount) || amount <= 0) {
            return NextResponse.json({ error: "ข้อมูลการโอนเหรียญไม่ถูกต้อง กรุณาระบุรหัสผู้รับและจำนวนเหรียญเป็นจำนวนเต็มบวก" }, { status: 400 });
        }

        if (auth.emp.emp_id.toUpperCase() === rawReceiverId) {
            return NextResponse.json({ error: "ไม่สามารถโอนเหรียญให้ตัวเองได้" }, { status: 400 });
        }

        // Perform transactional transfer (unlimited amount & unlimited rounds up to sender's Bronze balance)
        const result = await prisma.$transaction(async (tx) => {
            // 1. Check if receiver exists
            const receiver = await tx.employees.findUnique({
                where: { emp_id: rawReceiverId },
            });
            if (!receiver || !receiver.is_active) {
                throw new Error("ไม่พบรหัสพนักงานผู้รับ หรือพนักงานไม่ได้อยู่ในสถานะทำงาน");
            }

            // 2. Check sender's bronze balance
            const senderCoin = await tx.employee_coins.findUnique({
                where: {
                    emp_id_coin_type_id: {
                        emp_id: auth.emp.emp_id,
                        coin_type_id: "BRONZE",
                    },
                },
            });
            if (!senderCoin || senderCoin.balance < amount) {
                throw new Error(`เหรียญ Bronze ของคุณไม่เพียงพอ (คงเหลือ ${senderCoin?.balance ?? 0} เหรียญ)`);
            }

            // 3. Deduct sender coins
            await tx.employee_coins.update({
                where: { id: senderCoin.id },
                data: { balance: { decrement: amount }, updated_at: new Date() },
            });

            // 4. Increment receiver coins
            const receiverCoin = await tx.employee_coins.findUnique({
                where: { emp_id_coin_type_id: { emp_id: receiver.emp_id, coin_type_id: "BRONZE" } },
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
                        coin_type_id: "BRONZE",
                        balance: amount,
                    },
                });
            }

            // 5. Ledger entries (Sender & Receiver)
            await tx.coin_ledgers.create({
                data: {
                    emp_id: auth.emp.emp_id,
                    coin_type_id: "BRONZE",
                    amount: -amount,
                    transaction_type: "TRANSFER",
                    description: `Transferred to ${receiver.name}${message ? ` (${message})` : ""}`,
                },
            });

            await tx.coin_ledgers.create({
                data: {
                    emp_id: receiver.emp_id,
                    coin_type_id: "BRONZE",
                    amount: amount,
                    transaction_type: "TRANSFER",
                    description: `Received from ${auth.emp.name}${message ? ` (${message})` : ""}`,
                },
            });

            // 6. Record in coin_transfers table
            const transferRecord = await tx.coin_transfers.create({
                data: {
                    sender_emp_id: auth.emp.emp_id,
                    receiver_emp_id: receiver.emp_id,
                    amount,
                    message,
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

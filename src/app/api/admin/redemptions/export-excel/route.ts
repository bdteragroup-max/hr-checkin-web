import { NextResponse } from "next/server";
import * as ExcelJS from "exceljs";

export async function POST(req: Request) {
    try {
        const body = await req.json();
        const { data, status } = body;

        const workbook = new ExcelJS.Workbook();
        workbook.creator = "HR Check-in Web";
        workbook.created = new Date();

        const sheetName = status === 'pending' ? 'Pending Redemptions' : 'History Redemptions';
        const sheet = workbook.addWorksheet(sheetName);

        // Define columns
        sheet.columns = [
            { header: "วันที่แลก", key: "redeemed_at", width: 20 },
            { header: "รหัสพนักงาน", key: "emp_id", width: 15 },
            { header: "ชื่อพนักงาน", key: "employee_name", width: 26 },
            { header: "ของรางวัล", key: "reward_name", width: 30 },
            { header: "จำนวน", key: "quantity", width: 10 },
            { header: "เหรียญที่ใช้", key: "points_spent", width: 18 },
            { header: "ที่มาของเหรียญทอง (Gold Source)", key: "gold_source", width: 58 },
            { header: "สถานะ", key: "status", width: 15 },
            { header: "ผู้ประมวลผล", key: "processor_name", width: 25 },
            { header: "เหตุผลที่ยกเลิก", key: "cancelled_reason", width: 30 }
        ];

        // Style headers
        sheet.getRow(1).font = { bold: true };
        sheet.getRow(1).fill = {
            type: 'pattern',
            pattern: 'solid',
            fgColor: { argb: 'FFE5E7EB' }
        };

        // Add rows
        for (const r of (data || [])) {
            let coinsText = `${r.points_spent} ${r.coin_type_id || r.reward?.required_coin_type || ''}`;
            if (r.costs && Array.isArray(r.costs) && r.costs.length > 0) {
                coinsText = r.costs.map((c: any) => `${c.amount} ${c.coin_type}`).join(", ");
            } else if (r.reward?.costs && Array.isArray(r.reward.costs) && r.reward.costs.length > 0) {
                coinsText = r.reward.costs.map((c: any) => `${c.amount * (r.quantity || 1)} ${c.coin_type}`).join(", ");
            }

            let goldSourceText = "-";
            const ga = r.gold_attribution;
            if (ga && Number(ga.gold_spent) > 0) {
                const breakdownParts: string[] = [];
                if (ga.sales_coins > 0) breakdownParts.push(`การขาย ${ga.sales_coins}`);
                if (ga.activity_coins > 0) breakdownParts.push(`กิจกรรม/ผลงาน ${ga.activity_coins}`);
                if (ga.exchange_coins > 0) breakdownParts.push(`แลกจากเหรียญเงิน ${ga.exchange_coins}`);
                if (ga.manual_coins > 0) breakdownParts.push(`มอบพิเศษ ${ga.manual_coins}`);
                if (ga.unmatched_coins > 0) breakdownParts.push(`ไม่พบที่มา ${ga.unmatched_coins}`);

                const headerLine = `รวม ${ga.gold_spent} GOLD${ga.is_refunded ? " [คืนเหรียญแล้ว]" : ""}${
                    breakdownParts.length > 0 ? ` (${breakdownParts.join(", ")})` : ""
                }`;
                const itemLines = Array.isArray(ga.sources)
                    ? ga.sources.map((src: any) => {
                          const d = src.earned_at
                              ? new Date(src.earned_at).toLocaleDateString("th-TH")
                              : "-";
                          return `• [${src.category_label}] x${src.used_coins}: ${src.summary} (${d})`;
                      })
                    : [];
                goldSourceText = [headerLine, ...itemLines].join("\n");
            }

            const statusLabel =
                r.status === "pending"
                    ? "รออนุมัติ"
                    : r.status === "fulfilled"
                        ? "อนุมัติแล้ว"
                        : r.status === "cancelled"
                            ? "ยกเลิกแล้ว"
                            : "ปฏิเสธแล้ว";

            const addedRow = sheet.addRow({
                redeemed_at: new Date(r.redeemed_at).toLocaleString("th-TH"),
                emp_id: r.emp_id,
                employee_name: r.employee?.name || "",
                reward_name: r.reward?.name || "",
                quantity: r.quantity,
                points_spent: coinsText,
                gold_source: goldSourceText,
                status: statusLabel,
                processor_name: r.processor?.name || "-",
                cancelled_reason: r.cancelled_reason || "-"
            });
            addedRow.alignment = { vertical: "top", wrapText: true };
        }

        const buffer = await workbook.xlsx.writeBuffer();

        return new NextResponse(buffer as ArrayBuffer, {
            headers: {
                "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                "Content-Disposition": `attachment; filename="redemptions_${status}_${new Date().toISOString().slice(0, 10)}.xlsx"`
            }
        });
    } catch (e: any) {
        console.error("Export Redemptions Error:", e);
        return NextResponse.json({ error: e.message || "Failed to export" }, { status: 500 });
    }
}

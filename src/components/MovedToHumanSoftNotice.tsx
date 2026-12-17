"use client";

import Link from "next/link";
import {
    InformationCircleIcon,
    BuildingOfficeIcon,
    GlobeAltIcon,
    DocumentTextIcon,
    PresentationChartLineIcon,
    TruckIcon,
    BanknotesIcon,
    SparklesIcon,
    UserGroupIcon,
    TableCellsIcon,
} from "@heroicons/react/24/outline";

interface MovedToHumanSoftNoticeProps {
    moduleTitle: string;
    description: string;
    isAdmin?: boolean;
}

const EMPLOYEE_SHORTCUTS = [
    { href: "/directory", label: "รายชื่อพนักงาน", icon: UserGroupIcon },
    { href: "/project-checkin", label: "เช็คอินโครงการ", icon: BuildingOfficeIcon },
    { href: "/offsite-checkin", label: "เช็คอินนอกสถานที่", icon: GlobeAltIcon },
    { href: "/missing-checkin-report", label: "คำร้องขอเงินคืน (ลงเวลาไม่ครบ)", icon: DocumentTextIcon },
    { href: "/kpi", label: "KPI ของฉัน", icon: PresentationChartLineIcon },
    { href: "/travel-allowance", label: "เบี้ยเลี้ยง / ที่พัก", icon: TruckIcon },
    { href: "/welfare", label: "สวัสดิการและเงินช่วยเหลือ", icon: BanknotesIcon },
    { href: "/coins", label: "คลังเหรียญ & รางวัล", icon: SparklesIcon },
];

export default function MovedToHumanSoftNotice({
    moduleTitle,
    description,
    isAdmin = false,
}: MovedToHumanSoftNoticeProps) {
    return (
        <div
            style={{
                maxWidth: 760,
                margin: "32px auto",
                padding: "0 18px 80px",
            }}
        >
            <div
                style={{
                    background: "#ffffff",
                    border: "1px solid #e2e8f0",
                    borderRadius: 20,
                    overflow: "hidden",
                    boxShadow: "0 4px 20px rgba(15, 23, 42, 0.05)",
                }}
            >
                <div
                    style={{
                        height: 4,
                        background: "linear-gradient(90deg, #D93025 0%, #ef4444 100%)",
                    }}
                />

                <div style={{ padding: "28px 26px", textAlign: "center" }}>
                    <div
                        style={{
                            width: 56,
                            height: 56,
                            margin: "0 auto 14px",
                            borderRadius: 16,
                            background: "#fef2f2",
                            border: "1px solid #fee2e2",
                            color: "#D93025",
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "center",
                        }}
                    >
                        <InformationCircleIcon width={30} />
                    </div>

                    <h1
                        style={{
                            margin: "0 0 8px",
                            fontSize: 20,
                            fontWeight: 800,
                            color: "#0f172a",
                        }}
                    >
                        {moduleTitle} ย้ายไปใช้งานบน HumanSoft แล้ว
                    </h1>

                    <p
                        style={{
                            margin: "0 auto",
                            maxWidth: 540,
                            fontSize: 14,
                            lineHeight: 1.65,
                            color: "#475569",
                        }}
                    >
                        {description}
                    </p>

                    {isAdmin ? (
                        <div
                            style={{
                                marginTop: 22,
                                display: "flex",
                                justifyContent: "center",
                                gap: 10,
                                flexWrap: "wrap",
                            }}
                        >
                            <Link
                                href="/admin/payroll/monthly-summary"
                                style={{
                                    display: "inline-flex",
                                    alignItems: "center",
                                    gap: 8,
                                    height: 42,
                                    padding: "0 18px",
                                    borderRadius: 10,
                                    background: "#059669",
                                    color: "#ffffff",
                                    fontSize: 13.5,
                                    fontWeight: 700,
                                    textDecoration: "none",
                                }}
                            >
                                <TableCellsIcon width={18} />
                                <span>ดูสรุปเงินเดือนรายเดือน (Excel จาก HumanSoft API)</span>
                            </Link>
                            <Link
                                href="/admin"
                                style={{
                                    display: "inline-flex",
                                    alignItems: "center",
                                    height: 42,
                                    padding: "0 18px",
                                    borderRadius: 10,
                                    background: "#f1f5f9",
                                    color: "#334155",
                                    fontSize: 13.5,
                                    fontWeight: 700,
                                    textDecoration: "none",
                                }}
                            >
                                กลับหน้า Dashboard
                            </Link>
                        </div>
                    ) : (
                        <div style={{ marginTop: 26, textAlign: "left" }}>
                            <div
                                style={{
                                    fontSize: 12,
                                    fontWeight: 800,
                                    color: "#64748b",
                                    textTransform: "uppercase",
                                    letterSpacing: "0.5px",
                                    marginBottom: 12,
                                    textAlign: "center",
                                }}
                            >
                                เมนูที่ยังเปิดใช้งานบนระบบเว็บ Tera Group
                            </div>
                            <div
                                style={{
                                    display: "grid",
                                    gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
                                    gap: 10,
                                }}
                            >
                                {EMPLOYEE_SHORTCUTS.map((item) => {
                                    const Icon = item.icon;
                                    return (
                                        <Link
                                            key={item.href}
                                            href={item.href}
                                            style={{
                                                display: "flex",
                                                alignItems: "center",
                                                gap: 10,
                                                padding: "12px 14px",
                                                borderRadius: 12,
                                                border: "1px solid #e2e8f0",
                                                background: "#f8fafc",
                                                color: "#1e293b",
                                                fontSize: 13.5,
                                                fontWeight: 700,
                                                textDecoration: "none",
                                            }}
                                        >
                                            <Icon width={19} color="#D93025" style={{ flexShrink: 0 }} />
                                            <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                                                {item.label}
                                            </span>
                                        </Link>
                                    );
                                })}
                            </div>
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
}

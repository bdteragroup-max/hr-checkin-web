"use client";

import { useState, useMemo } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
    ClipboardDocumentListIcon,
    ArrowPathIcon,
    ArrowDownTrayIcon,
    MagnifyingGlassIcon,
    UserIcon,
    DocumentCheckIcon,
    BuildingOfficeIcon,
    BriefcaseIcon,
    EyeIcon,
    XMarkIcon,
    PencilSquareIcon,
    CheckIcon,
    TableCellsIcon,
    CheckCircleIcon,
    ClockIcon,
    ChartBarIcon,
    SparklesIcon
} from "@heroicons/react/24/outline";
import styles from "./page.module.css";

export default function AdminKPIPage() {
    const queryClient = useQueryClient();
    const [search, setSearch] = useState("");
    const [tab, setTab] = useState<"trial" | "permanent">("permanent");
    const [sessionFilter, setSessionFilter] = useState<string>("all");
    const [yearFilter, setYearFilter] = useState<string>("all");
    const [statusFilter, setStatusFilter] = useState<string>("all");

    // Modal State
    const [selectedEval, setSelectedEval] = useState<any>(null);
    const [isEditMode, setIsEditMode] = useState(false);
    const [editData, setEditData] = useState<any>(null);
    const [saving, setSaving] = useState(false);
    const [attendance, setAttendance] = useState<any>(null);

    // Approval Modal State
    const [showApproveConfirmModal, setShowApproveConfirmModal] = useState<number | null>(null);

    // Summary Excel Export Modal State
    const [showExportModal, setShowExportModal] = useState(false);
    const [exportYear, setExportYear] = useState(new Date().getFullYear().toString());
    const [exportSession, setExportSession] = useState("");
    const [exportStartDate, setExportStartDate] = useState("");
    const [exportEndDate, setExportEndDate] = useState("");
    const [isExporting, setIsExporting] = useState(false);

    const { data: list = [], isLoading: loading } = useQuery<any[]>({
        queryKey: ["admin-kpi"],
        queryFn: async () => {
            const res = await fetch("/api/admin/kpi");
            if (!res.ok) throw new Error("Failed to fetch");
            const data = await res.json();
            return data.list || [];
        }
    });

    const handleRetroAward = async () => {
        const cat = prompt("กรุณาระบุหมวดหมู่การประเมิน (เช่น MID_YEAR, ANNUAL, PROBATION):", "MID_YEAR");
        if (!cat) return;
        const yearStr = prompt("กรุณาระบุปี (เช่น 2026):", "2026");
        if (!yearStr) return;

        if (!confirm(`ยืนยันการแจกเหรียญ KPI ย้อนหลังสำหรับ ${cat} ปี ${yearStr} หรือไม่?`)) return;

        try {
            const res = await fetch("/api/admin/kpi/retro-award", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ category: cat, year: parseInt(yearStr, 10) })
            });
            const data = await res.json();
            if (res.ok) {
                alert(`สำเร็จ! แจกเหรียญให้พนักงาน ${data.awarded} คน (ข้าม ${data.skipped} คน) จากทั้งหมด ${data.total_found} รายการ`);
            } else {
                alert("ผิดพลาด: " + data.error);
            }
        } catch {
            alert("เกิดข้อผิดพลาดในการเชื่อมต่อ");
        }
    };

    const { permanentCount, trialCount, availableYears } = useMemo(() => {
        let perm = 0;
        let tr = 0;
        const years = new Set<string>();
        for (const item of list || []) {
            if (item.employee?.is_on_trial) tr++;
            else perm++;
            if (item.year) years.add(String(item.year));
        }
        return {
            permanentCount: perm,
            trialCount: tr,
            availableYears: Array.from(years).sort((a, b) => Number(b) - Number(a))
        };
    }, [list]);

    const tabList = useMemo(() => {
        return (list || []).filter((item) => {
            const isTrial = Boolean(item.employee?.is_on_trial);
            return tab === "trial" ? isTrial : !isTrial;
        });
    }, [list, tab]);

    const summaryStats = useMemo(() => {
        const total = tabList.length;
        const doneItems = tabList.filter((it) => it.status === "completed" || it.status === "APPROVED");
        const pendingApproval = tabList.filter(
            (it) => it.status === "PENDING_APPROVAL" || it.status === "pending_approval"
        ).length;
        const inProgress = tabList.filter(
            (it) =>
                it.status === "pending_supervisor" ||
                it.status === "pending_employee" ||
                it.status === "PENDING_APPROVAL" ||
                it.status === "pending_approval"
        ).length;
        const avgScore =
            doneItems.length > 0
                ? doneItems.reduce((sum, it) => sum + Number(it.total_supervisor_score || 0), 0) / doneItems.length
                : null;

        return {
            total,
            doneCount: doneItems.length,
            pendingApproval,
            inProgress,
            avgScore
        };
    }, [tabList]);

    const filtered = useMemo(() => {
        const q = search.trim().toLowerCase();
        return tabList.filter((item) => {
            const matchesSearch =
                !q ||
                (item.employee?.name || "").toLowerCase().includes(q) ||
                (item.employee?.emp_id || "").toLowerCase().includes(q) ||
                (item.employee?.departments?.name || "").toLowerCase().includes(q) ||
                (item.supervisor?.name || "").toLowerCase().includes(q);

            if (!matchesSearch) return false;

            if (yearFilter !== "all" && String(item.year || "") !== yearFilter) {
                return false;
            }

            if (sessionFilter !== "all") {
                const sName = String(item.session_name || "").toLowerCase();
                if (sessionFilter === "Mid-Year") {
                    if (!(item.category === "ANNUAL" && (!sName || sName.includes("mid-year"))) && item.category !== "MID_YEAR") {
                        return false;
                    }
                } else if (sessionFilter === "Year-End") {
                    if (!(item.category === "ANNUAL" && sName.includes("year-end"))) {
                        return false;
                    }
                } else if (sessionFilter === "MONTHLY") {
                    if (item.category !== "MONTHLY") return false;
                } else if (sessionFilter === "PROBATION") {
                    if (item.category !== "PROBATION") return false;
                }
            }

            if (statusFilter !== "all") {
                if (statusFilter === "done") {
                    if (item.status !== "completed" && item.status !== "APPROVED") return false;
                } else if (statusFilter === "PENDING_APPROVAL") {
                    if (item.status !== "PENDING_APPROVAL" && item.status !== "pending_approval") return false;
                } else if (item.status !== statusFilter) {
                    return false;
                }
            }

            return true;
        });
    }, [tabList, search, yearFilter, sessionFilter, statusFilter]);

    const getStatusLabel = (status: string) => {
        switch (status) {
            case "completed": return "ประเมินเสร็จสิ้น";
            case "APPROVED": return "อนุมัติแล้ว";
            case "pending_supervisor": return "รอหัวหน้าประเมิน";
            case "pending_employee": return "รอพนักงานประเมิน";
            case "draft": return "ร่าง (ยังไม่ส่ง)";
            case "PENDING_APPROVAL":
            case "pending_approval": return "รออนุมัติ";
            default: return status;
        }
    };

    const formatSessionLabel = (item: any) => {
        if (item.category === "ANNUAL" || item.category === "MID_YEAR") {
            const s = String(item.session_name || "");
            if (!s || s === "Mid-Year" || s.toLowerCase().includes("mid-year")) return "Mid-Year Assessment";
            if (s === "Year-End" || s.toLowerCase().includes("year-end")) return "Year-End Assessment";
            return s;
        }
        if (item.category === "MONTHLY") {
            return `KPI รายเดือน (${item.evaluation_no})`;
        }
        return `ทดลองงาน ครั้งที่ ${item.evaluation_no}`;
    };

    const handleExportPDF = (id: number) => {
        window.open(`/api/admin/kpi/pdf/${id}`, "_blank");
    };

    const handleExportIndividualExcel = (id: number) => {
        window.open(`/api/admin/kpi/excel/${id}`, "_blank");
    };

    const openView = async (evalData: any) => {
        setSelectedEval(evalData);
        setEditData(JSON.parse(JSON.stringify(evalData)));
        setIsEditMode(false);
        setAttendance(null);

        if (evalData.category === "ANNUAL") {
            try {
                const yr = Number(evalData.year) || new Date().getFullYear();
                const isYearEnd = String(evalData.session_name || "").toLowerCase().includes("year-end");
                const pStart = evalData.period_start
                    ? String(evalData.period_start).slice(0, 10)
                    : (isYearEnd ? `${yr}-07-01` : `${yr}-01-01`);
                const pEnd = evalData.period_end
                    ? String(evalData.period_end).slice(0, 10)
                    : (isYearEnd ? `${yr}-12-31` : `${yr}-06-30`);
                const aRes = await fetch(`/api/team/kpi/attendance?emp_id=${evalData.emp_id}&start=${pStart}&end=${pEnd}`, { cache: "no-store" });
                if (aRes.ok) {
                    const aData = await aRes.json();
                    setAttendance(aData.stats);
                }
            } catch (err) {
                console.error("Failed to fetch attendance:", err);
            }
        }
    };

    const updateEditItem = (index: number, field: string, value: any) => {
        const newItems = [...editData.items];
        newItems[index] = { ...newItems[index], [field]: value };

        const p1Items = newItems.filter((it) => it.section === "KPI");
        const p2Items = newItems.filter((it) => it.section === "CORE_VALUE");
        const p3Items = newItems.filter((it) => it.section === "COMPETENCY");

        const hasP3 = p3Items.length > 0;
        const w1 = hasP3 ? 0.70 : 0.80;
        const w2 = 0.20;
        const w3 = hasP3 ? 0.10 : 0;

        const s1 = p1Items.reduce((sum, it) => sum + (Number(it.weight) / 100) * (Number(it.supervisor_score) || 0), 0);
        const s2 = p2Items.length > 0 ? p2Items.reduce((sum, it) => sum + (Number(it.supervisor_score) || 0), 0) / p2Items.length : 0;
        const s3 = p3Items.length > 0 ? p3Items.reduce((sum, it) => sum + (Number(it.supervisor_score) || 0), 0) / p3Items.length : 0;

        const total = s1 * w1 + s2 * w2 + s3 * w3;

        let grade = "E";
        if (total >= 4.5) grade = "A";
        else if (total >= 3.5) grade = "B";
        else if (total >= 2.5) grade = "C";
        else if (total >= 1.5) grade = "D";

        setEditData({ ...editData, items: newItems, total_supervisor_score: total, grade });
    };

    const handleSave = async () => {
        setSaving(true);
        try {
            const res = await fetch("/api/admin/kpi", {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(editData)
            });
            if (res.ok) {
                queryClient.invalidateQueries({ queryKey: ["admin-kpi"] });
                setSelectedEval(editData);
                setIsEditMode(false);
            } else {
                alert("บันทึกไม่สำเร็จ");
            }
        } catch {
            alert("เกิดข้อผิดพลาด");
        } finally {
            setSaving(false);
        }
    };

    const handleApprove = (id: number) => {
        setShowApproveConfirmModal(id);
    };

    const executeApprove = async () => {
        if (!showApproveConfirmModal) return;
        try {
            const res = await fetch("/api/admin/kpi", {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ id: showApproveConfirmModal, status: "APPROVED" })
            });
            if (res.ok) {
                queryClient.invalidateQueries({ queryKey: ["admin-kpi"] });
            } else {
                alert("อนุมัติไม่สำเร็จ");
            }
        } catch {
            alert("เกิดข้อผิดพลาด");
        } finally {
            setShowApproveConfirmModal(null);
        }
    };

    const handleConfirmSummaryExport = async () => {
        let url = `/api/admin/kpi/export-excel?`;
        if (exportYear) url += `year=${encodeURIComponent(exportYear)}&`;
        if (exportSession) url += `session=${encodeURIComponent(exportSession)}&`;
        if (exportStartDate) url += `startDate=${encodeURIComponent(exportStartDate)}&`;
        if (exportEndDate) url += `endDate=${encodeURIComponent(exportEndDate)}&probationEndDate=${encodeURIComponent(exportEndDate)}&`;

        setIsExporting(true);
        try {
            const response = await fetch(url);
            if (!response.ok) throw new Error("Export failed");
            const blob = await response.blob();
            const downloadUrl = window.URL.createObjectURL(blob);
            const a = document.createElement("a");
            a.href = downloadUrl;
            const contentDisposition = response.headers.get("Content-Disposition");
            let filename = `KPI_Export_${new Date().getTime()}.xlsx`;
            if (contentDisposition) {
                const filenameMatch = contentDisposition.match(/filename="(.+?)"/);
                if (filenameMatch && filenameMatch.length === 2) {
                    filename = filenameMatch[1];
                }
            }
            a.download = filename;
            document.body.appendChild(a);
            a.click();
            a.remove();
            window.URL.revokeObjectURL(downloadUrl);
            setShowExportModal(false);
        } catch (error) {
            console.error("Error exporting file:", error);
            alert("เกิดข้อผิดพลาดในการดึงข้อมูล");
        } finally {
            setIsExporting(false);
        }
    };

    return (
        <div className={styles.wrap}>
            {/* --- TOP PAGE HEADER --- */}
            <div className={styles.header}>
                <div className={styles.headerLeft}>
                    <h1 className={styles.title}>สรุปผลการประเมิน KPI</h1>
                    <div className={styles.subtitle}>
                        จัดการ ตรวจสอบ และส่งออกรายงานการประเมินผลการปฏิบัติงานรายบุคคลและภาพรวม
                    </div>
                </div>
                <div className={styles.headerActions}>
                    <button
                        type="button"
                        className={`${styles.btnHeader} ${styles.btnHeaderGreen}`}
                        onClick={() => setShowExportModal(true)}
                    >
                        <ArrowDownTrayIcon width={16} />
                        <span>Export Excel ภาพรวม</span>
                    </button>
                    <button
                        type="button"
                        className={`${styles.btnHeader} ${styles.btnHeaderAmber}`}
                        onClick={handleRetroAward}
                    >
                        <SparklesIcon width={16} />
                        <span>แจกเหรียญย้อนหลัง</span>
                    </button>
                    <button
                        type="button"
                        className={`${styles.btnHeader} ${styles.btnHeaderSecondary}`}
                        onClick={() => queryClient.invalidateQueries({ queryKey: ["admin-kpi"] })}
                        disabled={loading}
                    >
                        <ArrowPathIcon width={16} className={loading ? "animate-spin" : ""} />
                        <span>รีเฟรช</span>
                    </button>
                </div>
            </div>

            {/* --- SYMMETRICAL 4-COLUMN SUMMARY CARDS --- */}
            <div className={styles.statsGrid}>
                <div className={styles.statCard}>
                    <div className={styles.statMeta}>
                        <div className={styles.statLabel}>รายการประเมินทั้งหมด</div>
                        <div className={styles.statValue}>{summaryStats.total}</div>
                        <div className={styles.statSub}>
                            {tab === "permanent" ? "กลุ่มพนักงานประจำ" : "กลุ่มพนักงานทดลองงาน"}
                        </div>
                    </div>
                    <div className={styles.statIconBox} style={{ background: "#fef2f2", color: "#D93025" }}>
                        <ClipboardDocumentListIcon width={22} />
                    </div>
                </div>

                <div className={styles.statCard}>
                    <div className={styles.statMeta}>
                        <div className={styles.statLabel}>เสร็จสิ้น / อนุมัติแล้ว</div>
                        <div className={styles.statValue} style={{ color: "#059669" }}>
                            {summaryStats.doneCount}
                        </div>
                        <div className={styles.statSub}>พร้อมดาวน์โหลดรายงาน</div>
                    </div>
                    <div className={styles.statIconBox} style={{ background: "#ecfdf5", color: "#059669" }}>
                        <CheckCircleIcon width={22} />
                    </div>
                </div>

                <div className={styles.statCard}>
                    <div className={styles.statMeta}>
                        <div className={styles.statLabel}>อยู่ระหว่างดำเนินการ</div>
                        <div className={styles.statValue} style={{ color: "#2563eb" }}>
                            {summaryStats.inProgress}
                        </div>
                        <div className={styles.statSub}>
                            รออนุมัติ {summaryStats.pendingApproval} รายการ
                        </div>
                    </div>
                    <div className={styles.statIconBox} style={{ background: "#eff6ff", color: "#2563eb" }}>
                        <ClockIcon width={22} />
                    </div>
                </div>

                <div className={styles.statCard}>
                    <div className={styles.statMeta}>
                        <div className={styles.statLabel}>คะแนนเฉลี่ยสุทธิ</div>
                        <div className={styles.statValue} style={{ color: "#0f172a" }}>
                            {summaryStats.avgScore !== null ? summaryStats.avgScore.toFixed(2) : "—"}
                        </div>
                        <div className={styles.statSub}>จากคะแนนเต็ม 5.00</div>
                    </div>
                    <div className={styles.statIconBox} style={{ background: "#f5f3ff", color: "#7c3aed" }}>
                        <ChartBarIcon width={22} />
                    </div>
                </div>
            </div>

            {/* --- SYMMETRICAL TABS + 4-COLUMN FILTER BAR --- */}
            <div className={styles.toolbarCard}>
                <div className={styles.tabsRow}>
                    <button
                        type="button"
                        className={`${styles.tabItem} ${tab === "permanent" ? styles.tabActive : ""}`}
                        onClick={() => setTab("permanent")}
                    >
                        <UserIcon width={17} />
                        <span>พนักงานประจำ</span>
                        <span className={styles.tabCount}>{permanentCount}</span>
                    </button>
                    <button
                        type="button"
                        className={`${styles.tabItem} ${tab === "trial" ? styles.tabActive : ""}`}
                        onClick={() => setTab("trial")}
                    >
                        <UserIcon width={17} />
                        <span>พนักงานทดลองงาน</span>
                        <span className={styles.tabCount}>{trialCount}</span>
                    </button>
                </div>

                <div className={styles.filterGrid}>
                    <div className={styles.filterField}>
                        <label className={styles.filterLabel}>ค้นหาพนักงาน / หน่วยงาน / ผู้ประเมิน</label>
                        <div className={styles.searchWrap}>
                            <MagnifyingGlassIcon width={17} className={styles.searchIcon} />
                            <input
                                className={styles.searchInput}
                                placeholder="ค้นหาชื่อ, รหัสพนักงาน, แผนก หรือผู้ประเมิน..."
                                value={search}
                                onChange={(e) => setSearch(e.target.value)}
                            />
                        </div>
                    </div>

                    <div className={styles.filterField}>
                        <label className={styles.filterLabel}>รอบ / ประเภทการประเมิน</label>
                        <select
                            className={styles.filterSelect}
                            value={sessionFilter}
                            onChange={(e) => setSessionFilter(e.target.value)}
                        >
                            <option value="all">ทุกรอบการประเมิน</option>
                            <option value="Mid-Year">Mid-Year Assessment (ครึ่งปีแรก)</option>
                            <option value="Year-End">Year-End Assessment (สิ้นปี)</option>
                            <option value="MONTHLY">KPI รายเดือน (Monthly)</option>
                            <option value="PROBATION">ทดลองงาน (Probation)</option>
                        </select>
                    </div>

                    <div className={styles.filterField}>
                        <label className={styles.filterLabel}>ปีที่ประเมิน</label>
                        <select
                            className={styles.filterSelect}
                            value={yearFilter}
                            onChange={(e) => setYearFilter(e.target.value)}
                        >
                            <option value="all">ทุกปี</option>
                            {availableYears.map((yr) => (
                                <option key={yr} value={yr}>
                                    ปี {yr}
                                </option>
                            ))}
                        </select>
                    </div>

                    <div className={styles.filterField}>
                        <label className={styles.filterLabel}>สถานะการประเมิน</label>
                        <select
                            className={styles.filterSelect}
                            value={statusFilter}
                            onChange={(e) => setStatusFilter(e.target.value)}
                        >
                            <option value="all">ทุกสถานะ</option>
                            <option value="PENDING_APPROVAL">รออนุมัติ (HR)</option>
                            <option value="done">เสร็จสิ้น / อนุมัติแล้ว</option>
                            <option value="pending_supervisor">รอหัวหน้าประเมิน</option>
                            <option value="pending_employee">รอพนักงานประเมิน</option>
                            <option value="draft">ร่าง (ยังไม่ส่ง)</option>
                        </select>
                    </div>
                </div>
            </div>

            {/* --- MAIN DATA TABLE CARD --- */}
            <div className={styles.card}>
                <div className={styles.cardTopAccent} />

                <div className={styles.tableHeader}>
                    <div className={styles.tableHeaderTitle}>
                        <DocumentCheckIcon width={19} color="#D93025" />
                        <span>รายการประเมินผลการปฏิบัติงาน</span>
                    </div>
                    <span className={styles.rowCount}>แสดง {filtered.length} รายการ</span>
                </div>

                <div className={styles.tableWrap}>
                    <table className={styles.table}>
                        <colgroup>
                            <col style={{ width: "20%" }} />
                            <col style={{ width: "18%" }} />
                            <col style={{ width: "13%" }} />
                            <col style={{ width: "15%" }} />
                            <col style={{ width: "12%" }} />
                            <col style={{ width: "9%" }} />
                            <col style={{ width: "13%" }} />
                        </colgroup>
                        <thead>
                            <tr>
                                <th className={styles.thLeft}>พนักงาน</th>
                                <th className={styles.thLeft}>หน่วยงาน / ตำแหน่ง</th>
                                <th className={styles.thLeft}>ผู้ประเมิน</th>
                                <th className={styles.thCenter}>รอบการประเมิน</th>
                                <th className={styles.thCenter}>สถานะ</th>
                                <th className={styles.thCenter}>คะแนน / เกรด</th>
                                <th className={styles.thCenter}>จัดการ</th>
                            </tr>
                        </thead>
                        <tbody>
                            {loading ? (
                                <tr>
                                    <td colSpan={7} className={styles.tdLoading}>
                                        <ArrowPathIcon width={24} className="animate-spin mx-auto mb-2 opacity-30" />
                                        กำลังโหลดข้อมูลการประเมิน...
                                    </td>
                                </tr>
                            ) : filtered.length === 0 ? (
                                <tr>
                                    <td colSpan={7} className={styles.tdEmpty}>
                                        ไม่พบรายการประเมินที่ตรงกับเงื่อนไขการค้นหา
                                    </td>
                                </tr>
                            ) : (
                                filtered.map((item) => {
                                    const isDone = item.status === "completed" || item.status === "APPROVED";
                                    const isPendingApproval =
                                        item.status === "PENDING_APPROVAL" || item.status === "pending_approval";
                                    const isAnnual = item.category === "ANNUAL" || item.category === "MID_YEAR";
                                    const gradeKey = item.grade ? styles[`grade_${item.grade}`] || "" : "";

                                    return (
                                        <tr key={item.id}>
                                            <td className={styles.tdLeft}>
                                                <div className={styles.empInfo}>
                                                    <div className={styles.empName} title={item.employee?.name}>
                                                        {item.employee?.name || "-"}
                                                    </div>
                                                    <span className={styles.empId}>
                                                        {item.employee?.emp_id || "-"}
                                                    </span>
                                                </div>
                                            </td>

                                            <td className={styles.tdLeft}>
                                                <div className={styles.deptCell}>
                                                    <div className={styles.deptName} title={item.employee?.departments?.name}>
                                                        <BuildingOfficeIcon width={13} color="#94a3b8" style={{ flexShrink: 0 }} />
                                                        <span>{item.employee?.departments?.name || "-"}</span>
                                                    </div>
                                                    <div className={styles.posTitle} title={item.employee?.job_positions?.title}>
                                                        <BriefcaseIcon width={13} color="#cbd5e1" style={{ flexShrink: 0 }} />
                                                        <span>{item.employee?.job_positions?.title || "-"}</span>
                                                    </div>
                                                </div>
                                            </td>

                                            <td className={styles.tdLeft}>
                                                <div className={styles.evaluatorName} title={item.supervisor?.name}>
                                                    {item.supervisor?.name || "-"}
                                                </div>
                                            </td>

                                            <td className={styles.tdCenter}>
                                                <div className={styles.sessionCell}>
                                                    <span className={styles.evalNo}>{formatSessionLabel(item)}</span>
                                                    {item.year && (
                                                        <span className={styles.evalYear}>ปี {item.year}</span>
                                                    )}
                                                </div>
                                            </td>

                                            <td className={styles.tdCenter}>
                                                <span className={`${styles.badge} ${styles["badge_" + item.status] || ""}`}>
                                                    <span className={styles.badgeDot} />
                                                    {getStatusLabel(item.status)}
                                                </span>
                                            </td>

                                            <td className={styles.tdCenter}>
                                                {isDone ? (
                                                    <div className={styles.scoreRow}>
                                                        <span className={styles.scoreVal}>
                                                            {Number(item.total_supervisor_score || 0).toFixed(2)}
                                                        </span>
                                                        {item.grade && (
                                                            <span className={`${styles.gradeVal} ${gradeKey}`}>
                                                                {item.grade}
                                                            </span>
                                                        )}
                                                    </div>
                                                ) : (
                                                    <span className={styles.scoreEmpty}>—</span>
                                                )}
                                            </td>

                                            <td className={styles.tdCenter}>
                                                <div className={styles.actions}>
                                                    <button
                                                        type="button"
                                                        className={styles.btnAction}
                                                        title="ดูรายละเอียด / แก้ไข"
                                                        onClick={() => openView(item)}
                                                    >
                                                        <EyeIcon width={17} />
                                                    </button>

                                                    {isPendingApproval && (
                                                        <button
                                                            type="button"
                                                            className={`${styles.btnAction} ${styles.btnApprove}`}
                                                            title="อนุมัติผลการประเมิน"
                                                            onClick={() => handleApprove(item.id)}
                                                        >
                                                            <CheckIcon width={17} />
                                                        </button>
                                                    )}

                                                    {isAnnual ? (
                                                        <button
                                                            type="button"
                                                            className={`${styles.btnActionPill} ${styles.btnExcel}`}
                                                            title="ดาวน์โหลด Excel รายบุคคล"
                                                            onClick={() => handleExportIndividualExcel(item.id)}
                                                        >
                                                            <TableCellsIcon width={15} />
                                                            <span>Excel</span>
                                                        </button>
                                                    ) : (
                                                        <button
                                                            type="button"
                                                            disabled
                                                            className={`${styles.btnActionPill} ${styles.btnMutedSlot}`}
                                                            title="รองรับเฉพาะการประเมินประจำปี (Mid-Year / Year-End)"
                                                        >
                                                            <TableCellsIcon width={15} />
                                                            <span>Excel</span>
                                                        </button>
                                                    )}

                                                    {isDone ? (
                                                        <button
                                                            type="button"
                                                            className={`${styles.btnAction} ${styles.btnPdf}`}
                                                            title="ดาวน์โหลด PDF"
                                                            onClick={() => handleExportPDF(item.id)}
                                                        >
                                                            <ArrowDownTrayIcon width={17} />
                                                        </button>
                                                    ) : (
                                                        <button
                                                            type="button"
                                                            disabled
                                                            className={`${styles.btnAction} ${styles.btnMutedSlot}`}
                                                            title="ดาวน์โหลด PDF ได้เมื่อประเมินเสร็จสิ้นแล้ว"
                                                        >
                                                            <ArrowDownTrayIcon width={17} />
                                                        </button>
                                                    )}
                                                </div>
                                            </td>
                                        </tr>
                                    );
                                })
                            )}
                        </tbody>
                    </table>
                </div>
            </div>

            {/* --- MODAL: VIEW / EDIT DETAILS --- */}
            {selectedEval && (
                <div
                    className={styles.modalOverlay}
                    onClick={() => {
                        if (!saving) setSelectedEval(null);
                    }}
                >
                    <div className={styles.modalContent} onClick={(e) => e.stopPropagation()}>
                        <div className={styles.modalHeader}>
                            <h2>
                                <ClipboardDocumentListIcon width={22} color="#D93025" />
                                <span>
                                    {isEditMode
                                        ? "แก้ไขข้อมูลการประเมิน (Admin Override)"
                                        : "รายละเอียดการประเมิน KPI"}
                                </span>
                            </h2>
                            <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                                {(selectedEval.category === "ANNUAL" || selectedEval.category === "MID_YEAR") && (
                                    <button
                                        type="button"
                                        onClick={() => handleExportIndividualExcel(selectedEval.id)}
                                        className={`${styles.btnActionPill} ${styles.btnExcel}`}
                                        style={{ padding: "0 12px" }}
                                        title="ดาวน์โหลดแบบฟอร์ม Excel รายบุคคล"
                                    >
                                        <TableCellsIcon width={16} />
                                        <span>Export Excel รายบุคคล</span>
                                    </button>
                                )}
                                {!isEditMode ? (
                                    <button
                                        type="button"
                                        onClick={() => setIsEditMode(true)}
                                        className={styles.btnAction}
                                        title="แก้ไข"
                                    >
                                        <PencilSquareIcon width={18} />
                                    </button>
                                ) : (
                                    <button
                                        type="button"
                                        onClick={handleSave}
                                        disabled={saving}
                                        className={`${styles.btnAction} ${styles.btnApprove}`}
                                        title="บันทึก"
                                    >
                                        {saving ? (
                                            <ArrowPathIcon width={18} className="animate-spin" />
                                        ) : (
                                            <CheckIcon width={18} />
                                        )}
                                    </button>
                                )}
                                <button
                                    type="button"
                                    onClick={() => setSelectedEval(null)}
                                    className={styles.btnAction}
                                    title="ปิด"
                                >
                                    <XMarkIcon width={18} />
                                </button>
                            </div>
                        </div>

                        <div className={styles.modalBody}>
                            {/* Symmetrical 4-Column Summary Strip */}
                            <div className={styles.section}>
                                <div className={styles.modalSummaryGrid}>
                                    <div className={styles.infoBox} style={{ borderLeft: "4px solid #0f172a" }}>
                                        <div className={styles.label}>พนักงาน</div>
                                        <div className={styles.value} style={{ fontSize: 14 }}>
                                            {selectedEval.employee?.name || "-"}
                                        </div>
                                        <div style={{ fontSize: 11, color: "#64748b", fontWeight: 600 }}>
                                            {selectedEval.employee?.emp_id} · {selectedEval.employee?.departments?.name || "-"}
                                        </div>
                                    </div>

                                    <div className={styles.infoBox} style={{ borderLeft: "4px solid #D93025" }}>
                                        <div className={styles.label}>รอบการประเมิน</div>
                                        <div className={styles.value} style={{ fontSize: 14 }}>
                                            {formatSessionLabel(selectedEval)}
                                        </div>
                                        <div style={{ fontSize: 11, color: "#64748b", fontWeight: 600 }}>
                                            ปี {selectedEval.year || "-"} · {getStatusLabel(selectedEval.status)}
                                        </div>
                                    </div>

                                    <div className={styles.infoBox} style={{ borderLeft: "4px solid #2563eb" }}>
                                        <div className={styles.label}>คะแนนรวม (สุทธิ)</div>
                                        <div className={styles.value} style={{ fontSize: 22, color: "#2563eb" }}>
                                            {Number(
                                                isEditMode
                                                    ? editData.total_supervisor_score
                                                    : selectedEval.total_supervisor_score
                                            ).toFixed(2)}
                                        </div>
                                    </div>

                                    <div className={styles.infoBox} style={{ borderLeft: "4px solid #059669" }}>
                                        <div className={styles.label}>เกรดที่ได้</div>
                                        <div className={styles.value} style={{ fontSize: 22, color: "#059669" }}>
                                            {(isEditMode ? editData.grade : selectedEval.grade) || "-"}
                                        </div>
                                    </div>
                                </div>
                            </div>

                            {/* Items Table */}
                            <div className={styles.section}>
                                {["KPI", "CORE_VALUE", "COMPETENCY"].map((sec) => {
                                    const items = (isEditMode ? editData.items : selectedEval.items)?.filter(
                                        (it: any) => it.section === sec
                                    );
                                    if (!items || items.length === 0) return null;

                                    return (
                                        <div key={sec} style={{ marginBottom: 20 }}>
                                            <div
                                                style={{
                                                    fontSize: 11.5,
                                                    fontWeight: 800,
                                                    color: "#334155",
                                                    background: "#f8fafc",
                                                    padding: "8px 12px",
                                                    borderLeft: "3px solid #D93025",
                                                    borderRadius: "0 8px 8px 0",
                                                    marginBottom: 10,
                                                    textTransform: "uppercase",
                                                    letterSpacing: "0.4px"
                                                }}
                                            >
                                                {sec === "KPI"
                                                    ? "ส่วนที่ 1: เป้าหมายการปฏิบัติงาน (Performance KPIs)"
                                                    : sec === "CORE_VALUE"
                                                      ? "ส่วนที่ 2: คุณลักษณะส่วนบุคคล (Core Values)"
                                                      : "ส่วนที่ 3: คุณลักษณะความเป็นผู้นำ (Competencies)"}
                                            </div>
                                            <table className={styles.rubricTable}>
                                                <thead>
                                                    <tr>
                                                        <th style={{ width: "44%" }}>หัวข้อ / ตัวชี้วัด</th>
                                                        <th style={{ width: "12%", textAlign: "center" }}>น้ำหนัก</th>
                                                        <th style={{ width: "30%" }}>ผลลัพธ์ (Actual)</th>
                                                        <th style={{ width: "14%", textAlign: "center" }}>คะแนน (1-5)</th>
                                                    </tr>
                                                </thead>
                                                <tbody>
                                                    {items.map((it: any) => {
                                                        const globalIdx = (
                                                            isEditMode ? editData.items : selectedEval.items
                                                        ).findIndex((x: any) => x.id === it.id);
                                                        return (
                                                            <tr key={it.id}>
                                                                <td>
                                                                    <div style={{ fontWeight: 700, fontSize: 13 }}>
                                                                        {it.objective}
                                                                    </div>
                                                                    <div style={{ fontSize: 11.5, color: "#64748b", marginTop: 2 }}>
                                                                        {it.indicator}
                                                                    </div>
                                                                    {(it.objective.includes("มาสาย") ||
                                                                        it.objective.includes("ลาป่วย") ||
                                                                        it.objective.includes("ลากิจ")) &&
                                                                        attendance &&
                                                                        (() => {
                                                                            const isLate = it.objective.includes("มาสาย");
                                                                            const isSick = it.objective.includes("ลาป่วย");
                                                                            const totalCnt = isLate
                                                                                ? attendance.latenessCount
                                                                                : isSick
                                                                                  ? attendance.sickLeaveCount
                                                                                  : attendance.personalLeaveCount;
                                                                            const hsCnt = isLate
                                                                                ? attendance.hsLatenessCount
                                                                                : isSick
                                                                                  ? attendance.hsSickLeaveCount
                                                                                  : attendance.hsPersonalLeaveCount;
                                                                            const localCnt = isLate
                                                                                ? attendance.localLatenessCount
                                                                                : isSick
                                                                                  ? attendance.localSickLeaveCount
                                                                                  : attendance.localPersonalLeaveCount;
                                                                            return (
                                                                                <div
                                                                                    style={{
                                                                                        fontSize: 10.5,
                                                                                        color: "#D93025",
                                                                                        fontWeight: 800,
                                                                                        marginTop: 5,
                                                                                        background: "#FEF2F2",
                                                                                        display: "inline-block",
                                                                                        padding: "3px 8px",
                                                                                        borderRadius: 5
                                                                                    }}
                                                                                >
                                                                                    สถิติรวม: {totalCnt} ครั้ง (HumanSoft API:{" "}
                                                                                    {hsCnt ?? 0} | ระบบเว็บ: {localCnt ?? 0})
                                                                                </div>
                                                                            );
                                                                        })()}
                                                                </td>
                                                                <td style={{ textAlign: "center" }}>
                                                                    {isEditMode ? (
                                                                        <input
                                                                            type="number"
                                                                            value={it.weight}
                                                                            onChange={(e) =>
                                                                                updateEditItem(globalIdx, "weight", e.target.value)
                                                                            }
                                                                            className={styles.modalInput}
                                                                            style={{ width: 64, textAlign: "center" }}
                                                                        />
                                                                    ) : (
                                                                        `${it.weight}%`
                                                                    )}
                                                                </td>
                                                                <td>
                                                                    {isEditMode ? (
                                                                        <input
                                                                            value={it.result_description || ""}
                                                                            onChange={(e) =>
                                                                                updateEditItem(
                                                                                    globalIdx,
                                                                                    "result_description",
                                                                                    e.target.value
                                                                                )
                                                                            }
                                                                            className={styles.modalInput}
                                                                        />
                                                                    ) : (
                                                                        it.result_description || "-"
                                                                    )}
                                                                </td>
                                                                <td style={{ textAlign: "center", fontWeight: 700 }}>
                                                                    {isEditMode ? (
                                                                        <input
                                                                            type="number"
                                                                            min="1"
                                                                            max="5"
                                                                            step="0.5"
                                                                            value={it.supervisor_score}
                                                                            onChange={(e) =>
                                                                                updateEditItem(
                                                                                    globalIdx,
                                                                                    "supervisor_score",
                                                                                    e.target.value
                                                                                )
                                                                            }
                                                                            className={styles.modalInput}
                                                                            style={{ width: 64, textAlign: "center" }}
                                                                        />
                                                                    ) : (
                                                                        Number(it.supervisor_score || 0).toFixed(1)
                                                                    )}
                                                                </td>
                                                            </tr>
                                                        );
                                                    })}
                                                </tbody>
                                            </table>
                                        </div>
                                    );
                                })}
                            </div>

                            {/* Symmetrical 2-Column Comments */}
                            <div className={styles.section}>
                                <div className={styles.grid}>
                                    <div className={styles.infoBox}>
                                        <div className={styles.label}>ความเห็นพนักงาน</div>
                                        <div className={styles.value} style={{ fontWeight: 500, fontSize: 13.5 }}>
                                            {isEditMode ? (
                                                <textarea
                                                    value={editData.employee_comment || ""}
                                                    onChange={(e) =>
                                                        setEditData({ ...editData, employee_comment: e.target.value })
                                                    }
                                                    className={styles.modalTextarea}
                                                />
                                            ) : (
                                                selectedEval.employee_comment || "-"
                                            )}
                                        </div>
                                    </div>
                                    <div className={styles.infoBox}>
                                        <div className={styles.label}>ความเห็นหัวหน้างาน</div>
                                        <div className={styles.value} style={{ fontWeight: 500, fontSize: 13.5 }}>
                                            {isEditMode ? (
                                                <textarea
                                                    value={editData.supervisor_comment || ""}
                                                    onChange={(e) =>
                                                        setEditData({ ...editData, supervisor_comment: e.target.value })
                                                    }
                                                    className={styles.modalTextarea}
                                                />
                                            ) : (
                                                selectedEval.supervisor_comment || "-"
                                            )}
                                        </div>
                                    </div>
                                </div>
                            </div>
                        </div>
                    </div>
                </div>
            )}

            {/* --- MODAL: SUMMARY EXPORT EXCEL --- */}
            {showExportModal && (
                <div className={styles.modalOverlay} onClick={() => !isExporting && setShowExportModal(false)}>
                    <div
                        className={`${styles.modalContent} ${styles.modalSmall}`}
                        onClick={(e) => e.stopPropagation()}
                    >
                        <div className={styles.modalHeader}>
                            <h2>
                                <ArrowDownTrayIcon width={20} color="#059669" />
                                <span>ส่งออกรายงาน Excel ภาพรวม</span>
                            </h2>
                            <button
                                type="button"
                                className={styles.btnAction}
                                disabled={isExporting}
                                onClick={() => setShowExportModal(false)}
                            >
                                <XMarkIcon width={20} />
                            </button>
                        </div>

                        <div className={styles.modalBody}>
                            <div className={styles.grid} style={{ marginBottom: 16 }}>
                                <div className={styles.formField}>
                                    <label className={styles.formLabel}>ปีที่ประเมิน</label>
                                    <input
                                        type="text"
                                        className={styles.formControl}
                                        value={exportYear}
                                        onChange={(e) => setExportYear(e.target.value)}
                                        placeholder="เช่น 2026 (เว้นว่าง = ทั้งหมด)"
                                    />
                                </div>

                                <div className={styles.formField}>
                                    <label className={styles.formLabel}>รอบการประเมิน (Session)</label>
                                    <select
                                        className={styles.formControl}
                                        value={exportSession}
                                        onChange={(e) => setExportSession(e.target.value)}
                                    >
                                        <option value="">ทั้งหมด (All)</option>
                                        <option value="Mid-Year">Mid-Year Assessment</option>
                                        <option value="Year-End">Year-End Assessment</option>
                                    </select>
                                </div>
                            </div>

                            <div className={styles.grid}>
                                <div className={styles.formField}>
                                    <label className={styles.formLabel}>วันที่เริ่มต้น (Start Date)</label>
                                    <input
                                        type="date"
                                        className={styles.formControl}
                                        value={exportStartDate}
                                        onChange={(e) => setExportStartDate(e.target.value)}
                                    />
                                    <span className={styles.formHint}>สำหรับคำนวณสถิติวันลา/มาสาย</span>
                                </div>

                                <div className={styles.formField}>
                                    <label className={styles.formLabel}>วันที่สิ้นสุด (End Date)</label>
                                    <input
                                        type="date"
                                        className={styles.formControl}
                                        value={exportEndDate}
                                        onChange={(e) => setExportEndDate(e.target.value)}
                                    />
                                    <span className={styles.formHint}>คำนวณวันลา/มาสาย & กรองวันพ้นโปร</span>
                                </div>
                            </div>
                        </div>

                        <div className={styles.modalFooter}>
                            <button
                                type="button"
                                className={styles.btnCancel}
                                disabled={isExporting}
                                onClick={() => setShowExportModal(false)}
                            >
                                ยกเลิก
                            </button>
                            <button
                                type="button"
                                className={styles.btnSave}
                                disabled={isExporting}
                                onClick={handleConfirmSummaryExport}
                            >
                                {isExporting ? "กำลังประมวลผล..." : "ดาวน์โหลด Excel"}
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* --- MODAL: APPROVE CONFIRM --- */}
            {showApproveConfirmModal !== null &&
                (() => {
                    const approveEval = list.find((it) => it.id === showApproveConfirmModal);
                    const isMidYear =
                        approveEval?.session_name === "Mid-Year" ||
                        approveEval?.session_name === "Mid-Year Assessment" ||
                        approveEval?.category === "MID_YEAR";
                    return (
                        <div className={styles.modalOverlay} onClick={() => setShowApproveConfirmModal(null)}>
                            <div
                                className={`${styles.modalContent} ${styles.modalSmall}`}
                                style={{ maxWidth: 440 }}
                                onClick={(e) => e.stopPropagation()}
                            >
                                <div className={styles.modalHeader}>
                                    <h2>ยืนยันการอนุมัติ</h2>
                                    <button
                                        type="button"
                                        className={styles.btnAction}
                                        onClick={() => setShowApproveConfirmModal(null)}
                                    >
                                        <XMarkIcon width={20} />
                                    </button>
                                </div>
                                <div className={styles.modalBody}>
                                    <p style={{ margin: 0, fontSize: "14.5px", color: "#334155", lineHeight: 1.6 }}>
                                        คุณต้องการยืนยันการอนุมัติผลการประเมินนี้ใช่หรือไม่?
                                        {isMidYear &&
                                            " หลังจากอนุมัติแล้วระบบจะดำเนินการแจกเหรียญรางวัลให้กับพนักงานตามเกรดที่ได้"}
                                    </p>
                                </div>
                                <div className={styles.modalFooter}>
                                    <button
                                        type="button"
                                        className={styles.btnCancel}
                                        onClick={() => setShowApproveConfirmModal(null)}
                                    >
                                        ยกเลิก
                                    </button>
                                    <button type="button" className={styles.btnSave} onClick={executeApprove}>
                                        ยืนยันการอนุมัติ
                                    </button>
                                </div>
                            </div>
                        </div>
                    );
                })()}
        </div>
    );
}

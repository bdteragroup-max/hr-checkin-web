"use client";

import { useState, useEffect } from "react";
import styles from "./HumanSoftSyncModal.module.css";
import {
    ArrowPathIcon,
    XMarkIcon,
    CheckCircleIcon,
    ExclamationTriangleIcon,
    UserPlusIcon,
    BuildingOffice2Icon,
    MagnifyingGlassIcon
} from "@heroicons/react/24/outline";

interface PreviewItem {
    emp_id: string;
    name: string;
    department: string;
    position: string;
    company: string;
    branch_id?: string;
    branch_name?: string;
    is_new: boolean;
    is_active: boolean;
    db_is_active?: boolean;
    is_status_changed_to_resigned?: boolean;
    resignation_date?: string | null;
    is_on_trial?: boolean;
    db_is_on_trial?: boolean;
    probation_end_date?: string | null;
    pass_probation_date?: string | null;
    is_status_changed_to_passed_probation?: boolean;
    is_status_changed_to_on_trial?: boolean;
    is_probation_status_changed?: boolean;
    hs_supervisor_id?: string | null;
    hs_supervisor_name?: string | null;
    db_supervisor_id?: string | null;
    db_supervisor_name?: string | null;
    is_missing_supervisor?: boolean;
    is_supervisor_different?: boolean;
}

interface HumanSoftSyncModalProps {
    isOpen: boolean;
    onClose: () => void;
    onSyncSuccess: () => void;
}

export default function HumanSoftSyncModal({
    isOpen,
    onClose,
    onSyncSuccess
}: HumanSoftSyncModalProps) {
    const [loading, setLoading] = useState(false);
    const [syncing, setSyncing] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const [totalHumanSoft, setTotalHumanSoft] = useState(0);
    const [newCount, setNewCount] = useState(0);
    const [existingCount, setExistingCount] = useState(0);
    const [resignedCount, setResignedCount] = useState(0);
    const [newlyResignedCount, setNewlyResignedCount] = useState(0);
    const [onTrialCount, setOnTrialCount] = useState(0);
    const [newlyPassedProbationCount, setNewlyPassedProbationCount] = useState(0);
    const [newlyOnTrialCount, setNewlyOnTrialCount] = useState(0);
    const [probationChangedCount, setProbationChangedCount] = useState(0);
    const [missingSupervisorCount, setMissingSupervisorCount] = useState(0);
    const [diffSupervisorCount, setDiffSupervisorCount] = useState(0);
    const [overwriteSupervisor, setOverwriteSupervisor] = useState(false);
    const [previewItems, setPreviewItems] = useState<PreviewItem[]>([]);
    const [tabFilter, setTabFilter] = useState<"all" | "new" | "probation" | "supervisor" | "existing" | "resigned">("new");
    const [searchQuery, setSearchQuery] = useState("");
    const [selectedEmpIds, setSelectedEmpIds] = useState<Set<string>>(new Set());

    const [syncResult, setSyncResult] = useState<{
        selectedCount?: number;
        createdCount: number;
        updatedCount: number;
        resignedUpdatedCount?: number;
        probationUpdatedCount?: number;
        passedProbationUpdatedCount?: number;
        supervisorUpdatedCount?: number;
        skippedCount: number;
        errors?: string[];
    } | null>(null);

    useEffect(() => {
        if (!isOpen) {
            setSyncResult(null);
            setError(null);
            return;
        }

        // Fetch dry run preview on open
        loadPreview();
    }, [isOpen]);

    async function loadPreview() {
        setLoading(true);
        setError(null);
        setSyncResult(null);
        try {
            const res = await fetch("/api/admin/employees/humansoft-sync?dry_run=true");
            const data = await res.json();
            if (!res.ok || !data.ok) {
                throw new Error(data.error || data.errors?.join(", ") || "FAILED_TO_FETCH_PREVIEW");
            }

            setTotalHumanSoft(data.totalHumanSoft || 0);
            setNewCount(data.newCount || 0);
            setExistingCount(data.existingCount || 0);
            const items: PreviewItem[] = data.previewItems || [];
            setPreviewItems(items);
            const rCount = data.resignedCount ?? items.filter(p => !p.is_active).length;
            const nrCount = data.newlyResignedCount ?? items.filter(p => p.is_status_changed_to_resigned).length;
            const otCount = data.onTrialCount ?? items.filter(p => p.is_active && p.is_on_trial).length;
            const npCount = data.newlyPassedProbationCount ?? items.filter(p => p.is_status_changed_to_passed_probation).length;
            const notCount = data.newlyOnTrialCount ?? items.filter(p => p.is_status_changed_to_on_trial).length;
            const pcCount = data.probationChangedCount ?? items.filter(p => p.is_probation_status_changed).length;
            const msCount = data.missingSupervisorCount ?? items.filter(p => p.is_missing_supervisor).length;
            const dsCount = data.diffSupervisorCount ?? items.filter(p => p.is_supervisor_different).length;

            setResignedCount(rCount);
            setNewlyResignedCount(nrCount);
            setOnTrialCount(otCount);
            setNewlyPassedProbationCount(npCount);
            setNewlyOnTrialCount(notCount);
            setProbationChangedCount(pcCount);
            setMissingSupervisorCount(msCount);
            setDiffSupervisorCount(dsCount);
            setOverwriteSupervisor(false);

            // Pre-select: new employees + probation changes + missing supervisor + newly resigned
            const defaultIds = items
                .filter(p => p.is_new || p.is_probation_status_changed || p.is_missing_supervisor || p.is_status_changed_to_resigned)
                .map(p => p.emp_id);

            if (defaultIds.length > 0) {
                setSelectedEmpIds(new Set(defaultIds));
                if ((data.newCount || 0) > 0) {
                    setTabFilter("new");
                } else if (pcCount > 0 && msCount === 0) {
                    setTabFilter("probation");
                } else if (msCount > 0 && pcCount === 0) {
                    setTabFilter("supervisor");
                } else if (pcCount > 0 || msCount > 0) {
                    setTabFilter("all");
                } else {
                    setTabFilter("resigned");
                }
            } else {
                setSelectedEmpIds(new Set(items.map(p => p.emp_id)));
                setTabFilter("all");
            }
        } catch (err: any) {
            console.error(err);
            setError(err.message || "เกิดข้อผิดพลาดในการตรวจสอบข้อมูลจาก HumanSoft");
        } finally {
            setLoading(false);
        }
    }

    async function handleExecuteSync() {
        if (selectedEmpIds.size === 0) return;
        setSyncing(true);
        setError(null);
        try {
            const res = await fetch("/api/admin/employees/humansoft-sync", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    dryRun: false,
                    selectedEmpIds: Array.from(selectedEmpIds),
                    overwriteSupervisor
                })
            });

            const data = await res.json();
            if (!res.ok || !data.ok) {
                throw new Error(data.error || data.errors?.join(", ") || "SYNC_FAILED");
            }

            setSyncResult({
                selectedCount: data.selectedCount,
                createdCount: data.createdCount || 0,
                updatedCount: data.updatedCount || 0,
                resignedUpdatedCount: data.resignedUpdatedCount || 0,
                probationUpdatedCount: data.probationUpdatedCount || 0,
                passedProbationUpdatedCount: data.passedProbationUpdatedCount || 0,
                supervisorUpdatedCount: data.supervisorUpdatedCount || 0,
                skippedCount: data.skippedCount || 0,
                errors: data.errors
            });

            // Trigger list reload in parent page
            onSyncSuccess();
        } catch (err: any) {
            console.error(err);
            setError(err.message || "เกิดข้อผิดพลาดในการซิงค์ข้อมูล");
        } finally {
            setSyncing(false);
        }
    }

    function toggleSelectOne(empId: string) {
        setSelectedEmpIds(prev => {
            const next = new Set(prev);
            if (next.has(empId)) next.delete(empId);
            else next.add(empId);
            return next;
        });
    }

    function selectOnlyNew() {
        const newIds = previewItems.filter(i => i.is_new).map(i => i.emp_id);
        setSelectedEmpIds(new Set(newIds));
        setTabFilter("new");
    }

    function selectOnlyPassedProbation() {
        const ids = previewItems.filter(i => i.is_status_changed_to_passed_probation).map(i => i.emp_id);
        setSelectedEmpIds(new Set(ids));
        setTabFilter("probation");
    }

    function selectOnlyProbationChanges() {
        const ids = previewItems.filter(i => i.is_probation_status_changed).map(i => i.emp_id);
        setSelectedEmpIds(new Set(ids));
        setTabFilter("probation");
    }

    function selectOnlyMissingSupervisor() {
        const ids = previewItems.filter(i => i.is_missing_supervisor).map(i => i.emp_id);
        setSelectedEmpIds(new Set(ids));
        setTabFilter("supervisor");
    }

    function selectOnlyNewlyResigned() {
        const ids = previewItems.filter(i => i.is_status_changed_to_resigned).map(i => i.emp_id);
        setSelectedEmpIds(new Set(ids));
        setTabFilter("resigned");
    }

    function selectOnlyResigned() {
        const resignedIds = previewItems.filter(i => !i.is_active).map(i => i.emp_id);
        setSelectedEmpIds(new Set(resignedIds));
        setTabFilter("resigned");
    }

    function selectAll() {
        setSelectedEmpIds(new Set(previewItems.map(i => i.emp_id)));
    }

    function clearAllSelection() {
        setSelectedEmpIds(new Set());
    }

    if (!isOpen) return null;

    const probationTabItemsCount = previewItems.filter(
        item => item.is_probation_status_changed || (item.is_active && item.is_on_trial)
    ).length;

    const supervisorTabItemsCount = previewItems.filter(
        item => item.is_missing_supervisor || (overwriteSupervisor && item.is_supervisor_different)
    ).length;

    const filteredItems = previewItems.filter(item => {
        if (tabFilter === "new" && !item.is_new) return false;
        if (tabFilter === "probation" && !(item.is_probation_status_changed || (item.is_active && item.is_on_trial))) return false;
        if (tabFilter === "supervisor" && !(item.is_missing_supervisor || item.is_supervisor_different)) return false;
        if (tabFilter === "existing" && item.is_new) return false;
        if (tabFilter === "resigned" && item.is_active) return false;
        if (searchQuery.trim()) {
            const q = searchQuery.toLowerCase().trim();
            const matchCode = item.emp_id.toLowerCase().includes(q);
            const matchName = item.name.toLowerCase().includes(q);
            const matchDept = item.department.toLowerCase().includes(q);
            const matchPos = item.position.toLowerCase().includes(q);
            const matchBranch = item.branch_name?.toLowerCase().includes(q);
            const matchSup = item.hs_supervisor_name?.toLowerCase().includes(q) || item.hs_supervisor_id?.toLowerCase().includes(q);
            if (!matchCode && !matchName && !matchDept && !matchPos && !matchBranch && !matchSup) return false;
        }
        return true;
    });

    const isAllFilteredSelected = filteredItems.length > 0 && filteredItems.every(i => selectedEmpIds.has(i.emp_id));
    const isSomeFilteredSelected = filteredItems.some(i => selectedEmpIds.has(i.emp_id));

    function toggleSelectFiltered() {
        setSelectedEmpIds(prev => {
            const next = new Set(prev);
            if (isAllFilteredSelected) {
                filteredItems.forEach(i => next.delete(i.emp_id));
            } else {
                filteredItems.forEach(i => next.add(i.emp_id));
            }
            return next;
        });
    }

    return (
        <div className={styles.overlay} onClick={(e) => e.target === e.currentTarget && !syncing && onClose()}>
            <div className={styles.modal}>
                {/* Header */}
                <div className={styles.header}>
                    <div className={styles.titleArea}>
                        <div className={styles.iconWrap}>
                            <ArrowPathIcon width={22} height={22} className={syncing ? styles.spinner : ""} />
                        </div>
                        <div>
                            <h2 className={styles.title}>ซิงค์ข้อมูลพนักงานจาก HumanSoft</h2>
                            <div className={styles.subtitle}>
                                เชื่อมต่อ HumanSoft Open API เพื่อนำเข้าและอัปเดตข้อมูลพนักงาน
                            </div>
                        </div>
                    </div>
                    <button
                        className={styles.closeBtn}
                        onClick={onClose}
                        disabled={syncing}
                        title="ปิด"
                    >
                        <XMarkIcon width={20} height={20} />
                    </button>
                </div>

                {/* Body */}
                <div className={styles.body}>
                    {error && (
                        <div className={styles.errorBanner}>
                            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                                <ExclamationTriangleIcon width={18} height={18} />
                                <span>{error}</span>
                            </div>
                        </div>
                    )}

                    {loading ? (
                        <div className={styles.loadingBox}>
                            <div className={styles.spinner} />
                            <span>กำลังตรวจสอบและดึงรายชื่อพนักงานจาก HumanSoft Open API...</span>
                        </div>
                    ) : syncResult ? (
                        /* Sync Finished Result Card */
                        <div className={styles.successCard}>
                            <div className={styles.successHeader}>
                                <CheckCircleIcon width={24} height={24} />
                                <span>การซิงค์ข้อมูลเสร็จสมบูรณ์เรียบร้อย</span>
                                {syncResult.selectedCount != null && (
                                    <span style={{ fontSize: 13, fontWeight: 500, color: "#166534", marginLeft: "auto" }}>
                                        (ดำเนินการซิงค์ตามที่เลือก {syncResult.selectedCount} คน)
                                    </span>
                                )}
                            </div>
                            <div className={styles.successMetrics} style={{ gridTemplateColumns: "repeat(auto-fit, minmax(130px, 1fr))" }}>
                                <div className={styles.metricBox}>
                                    <div className={styles.metricBoxTitle}>เพิ่มพนักงานใหม่</div>
                                    <div className={styles.metricBoxValue}>+{syncResult.createdCount} คน</div>
                                </div>
                                <div className={styles.metricBox}>
                                    <div className={styles.metricBoxTitle}>อัปเดตข้อมูลพนักงานเดิม</div>
                                    <div className={styles.metricBoxValue}>{syncResult.updatedCount} คน</div>
                                </div>
                                <div className={styles.metricBox} style={syncResult.supervisorUpdatedCount ? { background: "#eff6ff", borderColor: "#bfdbfe" } : undefined}>
                                    <div className={styles.metricBoxTitle} style={syncResult.supervisorUpdatedCount ? { color: "#1d4ed8" } : undefined}>อัปเดตหัวหน้างาน</div>
                                    <div className={styles.metricBoxValue} style={syncResult.supervisorUpdatedCount ? { color: "#2563eb" } : undefined}>{syncResult.supervisorUpdatedCount || 0} คน</div>
                                </div>
                                <div className={styles.metricBox} style={syncResult.probationUpdatedCount ? { background: "#f0fdf4", borderColor: "#bbf7d0" } : undefined}>
                                    <div className={styles.metricBoxTitle} style={syncResult.probationUpdatedCount ? { color: "#15803d" } : undefined}>อัปเดตสถานะทดลองงาน / ผ่านโปร</div>
                                    <div className={styles.metricBoxValue} style={syncResult.probationUpdatedCount ? { color: "#16a34a" } : undefined}>{syncResult.probationUpdatedCount || 0} คน</div>
                                    {Boolean(syncResult.passedProbationUpdatedCount) && (
                                        <div style={{ fontSize: 11, color: "#15803d", fontWeight: 600, marginTop: 2 }}>
                                            (ผ่านทดลองงาน {syncResult.passedProbationUpdatedCount} คน)
                                        </div>
                                    )}
                                </div>
                                <div className={styles.metricBox} style={syncResult.resignedUpdatedCount ? { background: "#fef2f2", borderColor: "#fecaca" } : undefined}>
                                    <div className={styles.metricBoxTitle} style={syncResult.resignedUpdatedCount ? { color: "#b91c1c" } : undefined}>อัปเดตพ้นสภาพ / ลาออก</div>
                                    <div className={styles.metricBoxValue} style={syncResult.resignedUpdatedCount ? { color: "#dc2626" } : undefined}>{syncResult.resignedUpdatedCount || 0} คน</div>
                                </div>
                                <div className={styles.metricBox}>
                                    <div className={styles.metricBoxTitle}>ข้าม / ไม่สำเร็จ</div>
                                    <div className={styles.metricBoxValue}>{syncResult.skippedCount} คน</div>
                                </div>
                            </div>
                            {syncResult.errors && syncResult.errors.length > 0 && (
                                <div style={{ fontSize: 12, color: "#b91c1c", marginTop: 8 }}>
                                    <strong>ข้อสังเกตบางรายการ:</strong>
                                    <ul style={{ paddingLeft: 18, margin: "4px 0 0" }}>
                                        {syncResult.errors.slice(0, 5).map((e, idx) => (
                                            <li key={idx}>{e}</li>
                                        ))}
                                    </ul>
                                </div>
                            )}
                        </div>
                    ) : (
                        /* Preview Stage */
                        <>
                            {/* Stats */}
                            <div className={styles.statsGrid}>
                                <div className={styles.statCard}>
                                    <span className={styles.statLabel}>ทั้งหมดใน HumanSoft</span>
                                    <span className={styles.statValue}>{totalHumanSoft} คน</span>
                                </div>
                                <div className={`${styles.statCard} ${newCount > 0 ? styles.statCardHighlight : ""}`}>
                                    <span className={styles.statLabel}>พนักงานใหม่ที่ตรวจพบ</span>
                                    <span className={styles.statValue}>+{newCount} คน</span>
                                </div>
                                <div
                                    className={styles.statCard}
                                    style={{
                                        background: probationChangedCount > 0 ? "#f0fdf4" : (onTrialCount > 0 ? "#fffbeb" : undefined),
                                        borderColor: probationChangedCount > 0 ? "#bbf7d0" : (onTrialCount > 0 ? "#fde68a" : undefined),
                                        cursor: "pointer"
                                    }}
                                    onClick={() => setTabFilter("probation")}
                                    title="คลิกเพื่อดูสถานะทดลองงานและพนักงานที่ผ่านทดลองงานแล้วใน HumanSoft"
                                >
                                    <span
                                        className={styles.statLabel}
                                        style={{ color: probationChangedCount > 0 ? "#15803d" : (onTrialCount > 0 ? "#b45309" : undefined) }}
                                    >
                                        ทดลองงาน (ใน HS)
                                    </span>
                                    <span
                                        className={styles.statValue}
                                        style={{ color: probationChangedCount > 0 ? "#16a34a" : (onTrialCount > 0 ? "#d97706" : undefined) }}
                                    >
                                        {onTrialCount} คน
                                    </span>
                                    {newlyPassedProbationCount > 0 && (
                                        <span style={{ fontSize: 11, fontWeight: 700, color: "#15803d", marginTop: 2 }}>
                                            ✓ ผ่านโปรใหม่ รอซิงค์ {newlyPassedProbationCount} คน
                                        </span>
                                    )}
                                    {newlyOnTrialCount > 0 && (
                                        <span style={{ fontSize: 11, fontWeight: 700, color: "#b45309", marginTop: 2 }}>
                                            รอซิงค์ทดลองงาน {newlyOnTrialCount} คน
                                        </span>
                                    )}
                                </div>
                                <div className={styles.statCard}>
                                    <span className={styles.statLabel}>มีในระบบแล้ว</span>
                                    <span className={styles.statValue}>{existingCount} คน</span>
                                </div>
                                <div
                                    className={styles.statCard}
                                    style={{
                                        background: resignedCount > 0 ? "#fef2f2" : undefined,
                                        borderColor: resignedCount > 0 ? "#fecaca" : undefined,
                                        cursor: "pointer"
                                    }}
                                    onClick={() => setTabFilter("resigned")}
                                    title="คลิกเพื่อดูรายชื่อพนักงานที่ลาออกใน HumanSoft"
                                >
                                    <span className={styles.statLabel} style={{ color: resignedCount > 0 ? "#b91c1c" : undefined }}>
                                        พนักงานลาออก (ใน HS)
                                    </span>
                                    <span className={styles.statValue} style={{ color: resignedCount > 0 ? "#dc2626" : undefined }}>
                                        {resignedCount} คน
                                    </span>
                                    {newlyResignedCount > 0 && (
                                        <span style={{ fontSize: 11, fontWeight: 700, color: "#dc2626", marginTop: 2 }}>
                                            รอซิงค์พ้นสภาพ {newlyResignedCount} คน
                                        </span>
                                    )}
                                </div>
                            </div>

                            {/* Filter Tabs & Search */}
                            <div className={styles.filterRow}>
                                <div className={styles.filterTabs}>
                                    <button
                                        type="button"
                                        className={`${styles.tabBtn} ${tabFilter === "new" ? styles.tabBtnActive : ""}`}
                                        onClick={() => setTabFilter("new")}
                                    >
                                        พนักงานใหม่ ({newCount})
                                    </button>
                                    <button
                                        type="button"
                                        className={`${styles.tabBtn} ${tabFilter === "probation" ? styles.tabBtnActive : ""}`}
                                        onClick={() => setTabFilter("probation")}
                                        style={
                                            tabFilter === "probation"
                                                ? { background: "#16a34a" }
                                                : probationChangedCount > 0
                                                    ? { color: "#15803d", fontWeight: 700 }
                                                    : undefined
                                        }
                                    >
                                        ทดลองงาน / ผ่านโปร ({probationTabItemsCount}{probationChangedCount > 0 ? ` • อัปเดตใหม่ ${probationChangedCount}` : ""})
                                    </button>
                                    {(missingSupervisorCount > 0 || diffSupervisorCount > 0) && (
                                        <button
                                            type="button"
                                            className={`${styles.tabBtn} ${tabFilter === "supervisor" ? styles.tabBtnActive : ""}`}
                                            onClick={() => setTabFilter("supervisor")}
                                            style={
                                                tabFilter === "supervisor"
                                                    ? { background: "#2563eb" }
                                                    : missingSupervisorCount > 0
                                                        ? { color: "#1d4ed8", fontWeight: 700 }
                                                        : undefined
                                            }
                                        >
                                            หัวหน้างาน ({supervisorTabItemsCount > 0 ? supervisorTabItemsCount : diffSupervisorCount}{missingSupervisorCount > 0 ? ` • ยังไม่มีหัวหน้า ${missingSupervisorCount}` : ""})
                                        </button>
                                    )}
                                    <button
                                        type="button"
                                        className={`${styles.tabBtn} ${tabFilter === "resigned" ? styles.tabBtnActive : ""}`}
                                        onClick={() => setTabFilter("resigned")}
                                        style={tabFilter === "resigned" ? { background: "#dc2626" } : (resignedCount > 0 ? { color: "#dc2626" } : undefined)}
                                    >
                                        พ้นสภาพ / ลาออก ({resignedCount}{newlyResignedCount > 0 ? ` • อัปเดตใหม่ ${newlyResignedCount}` : ""})
                                    </button>
                                    <button
                                        type="button"
                                        className={`${styles.tabBtn} ${tabFilter === "existing" ? styles.tabBtnActive : ""}`}
                                        onClick={() => setTabFilter("existing")}
                                    >
                                        มีในระบบแล้ว ({existingCount})
                                    </button>
                                    <button
                                        type="button"
                                        className={`${styles.tabBtn} ${tabFilter === "all" ? styles.tabBtnActive : ""}`}
                                        onClick={() => setTabFilter("all")}
                                    >
                                        ทั้งหมด ({totalHumanSoft})
                                    </button>
                                </div>
                                <div className={styles.searchWrap}>
                                    <MagnifyingGlassIcon width={16} height={16} className={styles.searchIcon} />
                                    <input
                                        type="text"
                                        className={styles.searchInput}
                                        placeholder="ค้นหารหัส, ชื่อ, แผนก, สาขา..."
                                        value={searchQuery}
                                        onChange={(e) => setSearchQuery(e.target.value)}
                                    />
                                </div>
                            </div>

                            {/* Selection Toolbar */}
                            <div className={styles.selectionBar}>
                                <div className={styles.selectionCountWrap}>
                                    <span>เลือกที่จะซิงค์:</span>
                                    <span className={styles.selectionCountBadge}>
                                        {selectedEmpIds.size} / {totalHumanSoft} คน
                                    </span>
                                </div>
                                <div className={styles.quickActions}>
                                    {newCount > 0 && (
                                        <button
                                            type="button"
                                            className={`${styles.quickBtn} ${styles.quickBtnHighlight}`}
                                            onClick={selectOnlyNew}
                                            title="เลือกเฉพาะพนักงานใหม่ที่ตรวจพบ"
                                        >
                                            + เลือกเฉพาะคนใหม่ ({newCount})
                                        </button>
                                    )}
                                    {newlyPassedProbationCount > 0 && (
                                        <button
                                            type="button"
                                            className={styles.quickBtn}
                                            onClick={selectOnlyPassedProbation}
                                            style={{ background: "#16a34a", borderColor: "#15803d", color: "#ffffff", fontWeight: 700 }}
                                            title="เลือกเฉพาะพนักงานที่ผ่านทดลองงานแล้วใน HumanSoft แต่ในเว็บยังเป็นสถานะทดลองงาน"
                                        >
                                            ✓ เลือกคนผ่านทดลองงานใหม่ ({newlyPassedProbationCount})
                                        </button>
                                    )}
                                    {probationChangedCount > newlyPassedProbationCount && (
                                        <button
                                            type="button"
                                            className={styles.quickBtn}
                                            onClick={selectOnlyProbationChanges}
                                            style={{ background: "#fffbeb", borderColor: "#fcd34d", color: "#b45309", fontWeight: 700 }}
                                            title="เลือกพนักงานที่มีการเปลี่ยนแปลงสถานะทดลองงานทั้งหมด"
                                        >
                                            เลือกอัปเดตสถานะทดลองงาน ({probationChangedCount})
                                        </button>
                                    )}
                                    {missingSupervisorCount > 0 && (
                                        <button
                                            type="button"
                                            className={styles.quickBtn}
                                            onClick={selectOnlyMissingSupervisor}
                                            style={{ background: "#2563eb", borderColor: "#1d4ed8", color: "#ffffff", fontWeight: 700 }}
                                            title="เลือกเฉพาะพนักงานที่ในเว็บยังไม่มีหัวหน้างาน แต่ใน HumanSoft ตั้งผู้อนุมัติลำดับ 1 ไว้แล้ว"
                                        >
                                            + เลือกคนที่ยังไม่มีหัวหน้า ({missingSupervisorCount})
                                        </button>
                                    )}
                                    {newlyResignedCount > 0 && (
                                        <button
                                            type="button"
                                            className={styles.quickBtn}
                                            onClick={selectOnlyNewlyResigned}
                                            style={{ background: "#dc2626", borderColor: "#b91c1c", color: "#ffffff", fontWeight: 700 }}
                                            title="เลือกเฉพาะพนักงานที่ลาออกใน HumanSoft แต่ในเว็บยังเป็นสถานะทำงานอยู่"
                                        >
                                            เลือกคนลาออกที่ยังไม่อัปเดต ({newlyResignedCount})
                                        </button>
                                    )}
                                    {resignedCount > 0 && (
                                        <button
                                            type="button"
                                            className={styles.quickBtn}
                                            onClick={selectOnlyResigned}
                                            style={{ background: "#fef2f2", borderColor: "#fecaca", color: "#b91c1c", fontWeight: 600 }}
                                            title="เลือกพนักงานที่ลาออกใน HumanSoft ทั้งหมด"
                                        >
                                            เลือกคนลาออกทั้งหมด ({resignedCount})
                                        </button>
                                    )}
                                    <button
                                        type="button"
                                        className={styles.quickBtn}
                                        onClick={selectAll}
                                    >
                                        เลือกทั้งหมด ({totalHumanSoft})
                                    </button>
                                    {filteredItems.length > 0 && filteredItems.length !== totalHumanSoft && (
                                        <button
                                            type="button"
                                            className={styles.quickBtn}
                                            onClick={toggleSelectFiltered}
                                        >
                                            {isAllFilteredSelected ? `ยกเลิกในหน้านี้ (${filteredItems.length})` : `เลือกในหน้านี้ (${filteredItems.length})`}
                                        </button>
                                    )}
                                    {selectedEmpIds.size > 0 && (
                                        <button
                                            type="button"
                                            className={styles.quickBtn}
                                            onClick={clearAllSelection}
                                            style={{ color: "#ef4444" }}
                                        >
                                            ล้างการเลือก
                                        </button>
                                    )}
                                </div>
                            </div>

                            {diffSupervisorCount > 0 && (
                                <label
                                    style={{
                                        display: "flex",
                                        alignItems: "center",
                                        gap: 8,
                                        fontSize: 12.5,
                                        color: "#334155",
                                        background: overwriteSupervisor ? "#eff6ff" : "#f8fafc",
                                        border: `1px solid ${overwriteSupervisor ? "#93c5fd" : "#e2e8f0"}`,
                                        borderRadius: 8,
                                        padding: "7px 12px",
                                        cursor: "pointer",
                                        userSelect: "none"
                                    }}
                                >
                                    <input
                                        type="checkbox"
                                        className={styles.checkbox}
                                        checked={overwriteSupervisor}
                                        onChange={(e) => setOverwriteSupervisor(e.target.checked)}
                                    />
                                    <span>
                                        <b>เขียนทับหัวหน้างานเดิมในเว็บให้ตรงกับผู้อนุมัติลำดับ 1 ใน HumanSoft</b>{" "}
                                        <span style={{ color: "#64748b" }}>
                                            (ค่าเริ่มต้นจะดึงหัวหน้าให้เฉพาะพนักงานใหม่ หรือคนที่ยังไม่มีหัวหน้างาน / หัวหน้าเดิมลาออกแล้ว — มีคนที่ตั้งไว้ต่างกัน {diffSupervisorCount} คน)
                                        </span>
                                    </span>
                                </label>
                            )}

                            {/* Preview Table */}
                            <div className={styles.tableContainer}>
                                <table className={styles.table}>
                                    <thead>
                                        <tr>
                                            <th style={{ width: 44, textAlign: "center" }}>
                                                <input
                                                    type="checkbox"
                                                    className={styles.checkbox}
                                                    checked={isAllFilteredSelected}
                                                    ref={el => {
                                                        if (el) el.indeterminate = isSomeFilteredSelected && !isAllFilteredSelected;
                                                    }}
                                                    onChange={toggleSelectFiltered}
                                                    title={isAllFilteredSelected ? "ยกเลิกเลือกรายการในหน้านี้" : "เลือกทั้งหมดในหน้านี้"}
                                                />
                                            </th>
                                            <th style={{ width: 92 }}>รหัส</th>
                                            <th style={{ minWidth: 180 }}>ชื่อ-นามสกุล</th>
                                            <th style={{ minWidth: 130 }}>แผนก</th>
                                            <th style={{ minWidth: 155 }}>ตำแหน่ง</th>
                                            <th style={{ minWidth: 165 }}>หัวหน้างาน (HS)</th>
                                            <th style={{ width: 130 }}>สาขา</th>
                                            <th style={{ minWidth: 145 }}>สังกัด</th>
                                            <th style={{ minWidth: 220 }}>สถานะ</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {filteredItems.length === 0 ? (
                                            <tr>
                                                <td colSpan={9} style={{ textAlign: "center", padding: 32, color: "#94a3b8" }}>
                                                    ไม่มีรายการในหมวดหมู่นี้
                                                </td>
                                            </tr>
                                        ) : (
                                            filteredItems.map(item => {
                                                const isSelected = selectedEmpIds.has(item.emp_id);
                                                return (
                                                    <tr
                                                        key={item.emp_id}
                                                        className={isSelected ? styles.selectedRow : ""}
                                                        onClick={() => toggleSelectOne(item.emp_id)}
                                                        style={{ cursor: "pointer" }}
                                                    >
                                                        <td style={{ textAlign: "center" }} onClick={(e) => e.stopPropagation()}>
                                                            <input
                                                                type="checkbox"
                                                                className={styles.checkbox}
                                                                checked={isSelected}
                                                                onChange={() => toggleSelectOne(item.emp_id)}
                                                            />
                                                        </td>
                                                        <td style={{ fontWeight: 700, whiteSpace: "nowrap" }}>{item.emp_id}</td>
                                                        <td style={{ fontWeight: 600, color: "#0f172a" }}>{item.name}</td>
                                                        <td>{item.department}</td>
                                                        <td>{item.position}</td>
                                                        <td>
                                                            {item.hs_supervisor_id ? (
                                                                <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
                                                                    <span style={{ fontSize: 12.5, fontWeight: 600, color: "#0f172a" }}>
                                                                        {item.hs_supervisor_name || item.hs_supervisor_id}
                                                                    </span>
                                                                    {item.is_missing_supervisor ? (
                                                                        <span style={{
                                                                            fontSize: 10.5,
                                                                            fontWeight: 700,
                                                                            color: "#1d4ed8",
                                                                            background: "#dbeafe",
                                                                            border: "1px solid #93c5fd",
                                                                            borderRadius: 4,
                                                                            padding: "1px 6px",
                                                                            width: "fit-content"
                                                                        }}>
                                                                            + ดึงหัวหน้าใหม่ ({item.hs_supervisor_id})
                                                                        </span>
                                                                    ) : item.is_supervisor_different ? (
                                                                        <span style={{
                                                                            fontSize: 10.5,
                                                                            fontWeight: 600,
                                                                            color: overwriteSupervisor ? "#1d4ed8" : "#64748b",
                                                                            background: overwriteSupervisor ? "#eff6ff" : "#f1f5f9",
                                                                            border: `1px solid ${overwriteSupervisor ? "#bfdbfe" : "#e2e8f0"}`,
                                                                            borderRadius: 4,
                                                                            padding: "1px 6px",
                                                                            width: "fit-content"
                                                                        }}>
                                                                            {overwriteSupervisor
                                                                                ? `จะเปลี่ยนจาก ${item.db_supervisor_id} → ${item.hs_supervisor_id}`
                                                                                : `ในเว็บใช้ ${item.db_supervisor_id}`}
                                                                        </span>
                                                                    ) : (
                                                                        <span style={{ fontSize: 11, color: "#64748b" }}>
                                                                            {item.hs_supervisor_id}
                                                                        </span>
                                                                    )}
                                                                </div>
                                                            ) : (
                                                                <span style={{ color: "#94a3b8", fontSize: 12 }}>—</span>
                                                            )}
                                                        </td>
                                                        <td style={{ whiteSpace: "nowrap" }}>
                                                            <span style={{
                                                                fontSize: 12,
                                                                fontWeight: 600,
                                                                color: item.branch_name && item.branch_name !== "สำนักงานใหญ่" ? "#0284c7" : "#475569",
                                                                background: item.branch_name && item.branch_name !== "สำนักงานใหญ่" ? "#e0f2fe" : "#f1f5f9",
                                                                padding: "2px 8px",
                                                                borderRadius: 6,
                                                                display: "inline-block",
                                                                border: item.branch_name && item.branch_name !== "สำนักงานใหญ่" ? "1px solid #bae6fd" : "1px solid #e2e8f0"
                                                            }}>
                                                                {item.branch_name || "สำนักงานใหญ่"}
                                                            </span>
                                                        </td>
                                                        <td>
                                                            <span style={{ fontSize: 12, color: "#64748b" }}>
                                                                {item.company}
                                                            </span>
                                                        </td>
                                                        <td>
                                                            <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                                                                {item.is_new ? (
                                                                    <span className={styles.badgeNew}>
                                                                        <UserPlusIcon width={13} height={13} />
                                                                        พนักงานใหม่
                                                                    </span>
                                                                ) : (
                                                                    <span className={styles.badgeExisting}>
                                                                        มีในระบบแล้ว
                                                                    </span>
                                                                )}
                                                                {item.is_active && item.is_status_changed_to_passed_probation && (
                                                                    <span
                                                                        style={{
                                                                            display: "inline-flex",
                                                                            alignItems: "center",
                                                                            padding: "3px 9px",
                                                                            borderRadius: 999,
                                                                            fontSize: 11,
                                                                            fontWeight: 700,
                                                                            background: "#dcfce7",
                                                                            color: "#15803d",
                                                                            border: "1px solid #86efac",
                                                                            whiteSpace: "nowrap"
                                                                        }}
                                                                    >
                                                                        ✓ ผ่านทดลองงานแล้ว • รอซิงค์
                                                                        {item.pass_probation_date ? ` (บรรจุ ${item.pass_probation_date})` : ""}
                                                                    </span>
                                                                )}
                                                                {item.is_active && item.is_status_changed_to_on_trial && (
                                                                    <span
                                                                        style={{
                                                                            display: "inline-flex",
                                                                            alignItems: "center",
                                                                            padding: "3px 9px",
                                                                            borderRadius: 999,
                                                                            fontSize: 11,
                                                                            fontWeight: 700,
                                                                            background: "#fef3c7",
                                                                            color: "#b45309",
                                                                            border: "1px solid #fcd34d",
                                                                            whiteSpace: "nowrap"
                                                                        }}
                                                                    >
                                                                        ⏳ ทดลองงาน • รอซิงค์
                                                                        {item.probation_end_date ? ` (ครบ ${item.probation_end_date})` : ""}
                                                                    </span>
                                                                )}
                                                                {item.is_active && !item.is_probation_status_changed && item.is_on_trial && (
                                                                    <span
                                                                        style={{
                                                                            display: "inline-flex",
                                                                            alignItems: "center",
                                                                            padding: "3px 9px",
                                                                            borderRadius: 999,
                                                                            fontSize: 11,
                                                                            fontWeight: 600,
                                                                            background: "#fffbeb",
                                                                            color: "#d97706",
                                                                            border: "1px solid #fde68a",
                                                                            whiteSpace: "nowrap"
                                                                        }}
                                                                    >
                                                                        ทดลองงาน
                                                                        {item.probation_end_date ? ` (ครบ ${item.probation_end_date})` : ""}
                                                                    </span>
                                                                )}
                                                                {item.is_active && !item.is_probation_status_changed && !item.is_on_trial && item.pass_probation_date && (
                                                                    <span
                                                                        style={{
                                                                            display: "inline-flex",
                                                                            alignItems: "center",
                                                                            padding: "3px 9px",
                                                                            borderRadius: 999,
                                                                            fontSize: 11,
                                                                            fontWeight: 600,
                                                                            background: "#f0fdf4",
                                                                            color: "#166534",
                                                                            border: "1px solid #bbf7d0",
                                                                            whiteSpace: "nowrap"
                                                                        }}
                                                                    >
                                                                        ผ่านทดลองงานแล้ว
                                                                    </span>
                                                                )}
                                                                {!item.is_active && (
                                                                    item.is_status_changed_to_resigned ? (
                                                                        <span className={styles.badgeResigned} style={{ fontWeight: 700 }}>
                                                                            เพิ่งลาออก • รอซิงค์พ้นสภาพ
                                                                            {item.resignation_date ? ` (${item.resignation_date})` : ""}
                                                                        </span>
                                                                    ) : (
                                                                        <span
                                                                            style={{
                                                                                display: "inline-flex",
                                                                                alignItems: "center",
                                                                                padding: "3px 9px",
                                                                                borderRadius: 999,
                                                                                fontSize: 11,
                                                                                fontWeight: 600,
                                                                                background: "#f1f5f9",
                                                                                color: "#64748b",
                                                                                border: "1px solid #cbd5e1",
                                                                                whiteSpace: "nowrap"
                                                                            }}
                                                                        >
                                                                            อัปเดตพ้นสภาพแล้ว
                                                                            {item.resignation_date ? ` (${item.resignation_date})` : ""}
                                                                        </span>
                                                                    )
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
                        </>
                    )}
                </div>

                {/* Footer */}
                <div className={styles.footer}>
                    <div className={styles.footerInfo}>
                        {syncing
                            ? "กำลังดำเนินการซิงค์ข้อมูล กรุณารอสักครู่..."
                            : syncResult
                                ? "ข้อมูลพนักงานในระบบได้รับการอัปเดตแล้ว"
                                : "* ระบบจะแมป แผนก, ตำแหน่ง, หัวหน้างาน, สาขา, บริษัท (TG, TE, TP) และสถานะทดลองงาน/ผ่านโปร ให้อัตโนมัติ"}
                    </div>
                    <div style={{ display: "flex", gap: 10 }}>
                        <button
                            type="button"
                            className={styles.btnCancel}
                            onClick={onClose}
                            disabled={syncing}
                        >
                            {syncResult ? "ปิดหน้าต่าง" : "ยกเลิก"}
                        </button>
                        {!syncResult && (
                            <button
                                type="button"
                                className={styles.btnPrimary}
                                onClick={handleExecuteSync}
                                disabled={loading || syncing || selectedEmpIds.size === 0}
                            >
                                <ArrowPathIcon width={16} height={16} className={syncing ? styles.spinner : ""} />
                                <span>
                                    {syncing
                                        ? "กำลังซิงค์ข้อมูล..."
                                        : selectedEmpIds.size === 0
                                            ? "กรุณาเลือกพนักงานที่จะซิงค์"
                                            : selectedEmpIds.size === totalHumanSoft
                                                ? `เริ่มซิงค์ข้อมูลทั้งหมด (${totalHumanSoft})`
                                                : `เริ่มซิงค์ข้อมูล (เลือก ${selectedEmpIds.size} คน)`}
                                </span>
                            </button>
                        )}
                    </div>
                </div>
            </div>
        </div>
    );
}

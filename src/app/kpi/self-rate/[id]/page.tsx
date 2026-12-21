"use client";

import { useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import {
    ChevronLeftIcon,
    CheckBadgeIcon,
    InformationCircleIcon,
    ArrowPathIcon,
    UserCircleIcon,
    TableCellsIcon,
    PlusIcon,
    TrashIcon
} from "@heroicons/react/24/solid";
import styles from "./page.module.css";

function resolveEvalPeriodDates(ev: any): { start: string; end: string } {
    const yr = Number(ev?.year) || new Date().getFullYear();
    const isYearEnd = String(ev?.session_name || "").toLowerCase().includes("year-end");
    const defaultStart = isYearEnd ? `${yr}-07-01` : `${yr}-01-01`;
    const defaultEnd = isYearEnd ? `${yr}-12-31` : `${yr}-06-30`;
    const sMatch = ev?.period_start ? String(ev.period_start).match(/^(\d{4}-\d{2}-\d{2})/) : null;
    const eMatch = ev?.period_end ? String(ev.period_end).match(/^(\d{4}-\d{2}-\d{2})/) : null;
    return {
        start: sMatch ? sMatch[1] : defaultStart,
        end: eMatch ? eMatch[1] : defaultEnd,
    };
}

function formatDateThaiShort(isoDate: string): string {
    const [y, m, d] = String(isoDate).slice(0, 10).split("-").map(Number);
    if (!y || !m || !d) return isoDate;
    return `${String(d).padStart(2, "0")}/${String(m).padStart(2, "0")}/${y + 543}`;
}

function buildAttendanceResultText(
    label: string,
    totalCount: number,
    hsCount: number,
    localCount: number,
    dates: string[],
    hsConnected: boolean
): string {
    if (!hsConnected) {
        return `${label} ${totalCount} ครั้ง`;
    }
    const datePart = dates && dates.length > 0 ? ` (${dates.map(formatDateThaiShort).join(", ")})` : "";
    return `${label} ${totalCount} ครั้ง [HumanSoft API: ${hsCount} ครั้ง | ระบบเว็บ: ${localCount} ครั้ง]${datePart}`;
}

export default function KPISelfRatePage() {
    const { id } = useParams();
    const router = useRouter();

    const [evaluation, setEvaluation] = useState<any>(null);
    const [loading, setLoading] = useState(true);
    const [syncingHs, setSyncingHs] = useState(false);
    const [submitting, setSubmitting] = useState(false);

    const [items, setItems] = useState<any[]>([]);
    const [devItems, setDevItems] = useState<any[]>([]);
    const [comment, setComment] = useState("");
    const [attendance, setAttendance] = useState<any>(null);

    const applyAttendanceToItems = (currentItems: any[], stats: any) => {
        if (!stats) return currentItems;
        return currentItems.map((it: any) => {
            if (it.objective.includes("มาสาย")) {
                return {
                    ...it,
                    result_description: buildAttendanceResultText(
                        "มาสาย",
                        stats.latenessCount,
                        stats.hsLatenessCount ?? 0,
                        stats.localLatenessCount ?? 0,
                        stats.lateDates || [],
                        !!stats.humansoftConnected
                    ),
                    employee_score: stats.latenessScore,
                };
            }
            if (it.objective.includes("ลาป่วย")) {
                return {
                    ...it,
                    result_description: buildAttendanceResultText(
                        "ลาป่วย",
                        stats.sickLeaveCount,
                        stats.hsSickLeaveCount ?? 0,
                        stats.localSickLeaveCount ?? 0,
                        stats.sickLeaveDates || [],
                        !!stats.humansoftConnected
                    ),
                    employee_score: stats.sickLeaveScore,
                };
            }
            if (it.objective.includes("ลากิจ")) {
                return {
                    ...it,
                    result_description: buildAttendanceResultText(
                        "ลากิจ",
                        stats.personalLeaveCount,
                        stats.hsPersonalLeaveCount ?? 0,
                        stats.localPersonalLeaveCount ?? 0,
                        stats.personalLeaveDates || [],
                        !!stats.humansoftConnected
                    ),
                    employee_score: stats.personalLeaveScore,
                };
            }
            return it;
        });
    };

    const handleRefreshHumanSoft = async () => {
        if (!evaluation || syncingHs) return;
        setSyncingHs(true);
        try {
            const period = resolveEvalPeriodDates(evaluation);
            const aRes = await fetch(
                `/api/team/kpi/attendance?emp_id=${evaluation.emp_id}&start=${period.start}&end=${period.end}&refresh=1`,
                { cache: "no-store" }
            );
            const ct = aRes.headers.get("content-type") || "";
            if (aRes.ok && ct.includes("application/json")) {
                const aData = await aRes.json();
                if (aData?.ok && aData.stats) {
                    setAttendance(aData.stats);
                    setItems(prev => applyAttendanceToItems(prev, aData.stats));
                }
            }
        } catch {
            // ignore
        } finally {
            setSyncingHs(false);
        }
    };

    useEffect(() => {
        fetch("/api/kpi", { cache: "no-store" })
            .then(async r => {
                const ct = r.headers.get("content-type") || "";
                if (!r.ok || !ct.includes("application/json")) return null;
                return r.json();
            })
            .then(async data => {
                if (data?.ok && Array.isArray(data.list)) {
                    const found = data.list.find((e: any) => e.id === Number(id));
                    if (found) {
                        setEvaluation(found);
                        let attendanceStats: any = null;
                        if (found.category === 'ANNUAL') {
                            try {
                                const period = resolveEvalPeriodDates(found);
                                const aRes = await fetch(`/api/team/kpi/attendance?emp_id=${found.emp_id}&start=${period.start}&end=${period.end}`, { cache: "no-store" });
                                const aCt = aRes.headers.get("content-type") || "";
                                if (aRes.ok && aCt.includes("application/json")) {
                                    const aData = await aRes.json();
                                    attendanceStats = aData.stats;
                                    setAttendance(aData.stats);
                                }
                            } catch {
                                // ignore
                            }
                        }

                        const baseItems = found.items.filter((it: any) => it.section !== "DEVELOPMENT").map((it: any) => ({
                            ...it,
                            result_description: it.result_description || "",
                            employee_score: it.employee_score || 0
                        }));
                        setItems(attendanceStats ? applyAttendanceToItems(baseItems, attendanceStats) : baseItems);

                        const existingDev = found.items.filter((it: any) => it.section === "DEVELOPMENT");
                        if (existingDev.length > 0) {
                            setDevItems(existingDev);
                        } else if (found.category === "ANNUAL") {
                            setDevItems([{ objective: "", indicator: "", target_1: "", result_description: "", section: "DEVELOPMENT" }]);
                        }

                        setComment(found.employee_comment || "");
                    }
                }
            })
            .finally(() => setLoading(false));
    }, [id]);

    const updateItem = (index: number, field: string, value: any) => {
        const newItems = [...items];
        newItems[index] = { ...newItems[index], [field]: value };
        setItems(newItems);
    };

    const addDevItem = () => {
        setDevItems([...devItems, { objective: "", indicator: "", target_1: "", result_description: "", section: "DEVELOPMENT" }]);
    };

    const removeDevItem = (index: number) => {
        const next = [...devItems];
        next.splice(index, 1);
        setDevItems(next);
    };

    const updateDevItem = (index: number, field: string, value: any) => {
        const next = [...devItems];
        next[index] = { ...next[index], [field]: value };
        setDevItems(next);
    };

    const handleSubmit = async () => {
        const hasValidText = (val: string) => val && /[a-zA-Z0-9ก-๙]/.test(val);
        // Validation: Competency is only required if employee is a supervisor
        const isLeader = evaluation.employee?._count?.subordinates > 0;
        const incomplete = items.find(it => {
            if (it.section === "COMPETENCY" && !isLeader) return false;
            // Skip validation for locked attendance items
            if (it.objective.includes("มาสาย") || it.objective.includes("ลาป่วย") || it.objective.includes("ลากิจ")) return false;
            return (!hasValidText(it.result_description) || it.employee_score === 0);
        });

        if (incomplete) {
            alert("กรุณาระบุผลงานและคะแนนประเมินตนเองให้ครบทุกหัวข้อ และต้องมีตัวอักษรหรือตัวเลข (ห้ามระบุเฉพาะอักขระพิเศษ)" + (!isLeader ? " (ยกเว้นส่วนที่หัวหน้าประเมิน)" : ""));
            return;
        }

        if (comment && !hasValidText(comment)) {
            alert("ช่องความคิดเห็นต้องมีตัวอักษรหรือตัวเลข (ห้ามระบุเฉพาะอักขระพิเศษ)");
            return;
        }

        setSubmitting(true);
        try {
            const res = await fetch("/api/kpi/self-rate", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    evaluation_id: Number(id),
                    items: [...items, ...devItems],
                    employee_comment: comment
                })
            });

            if (res.ok) {
                router.push("/kpi?success=true");
            } else {
                const data = await res.json().catch(() => ({}));
                if (data?.alreadySubmitted) {
                    router.push("/kpi?success=true");
                    return;
                }
                alert(data?.message || data?.error || "เกิดข้อผิดพลาด");
            }
        } catch (e) {
            alert("ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์ได้");
        } finally {
            setSubmitting(false);
        }
    };

    if (loading) return <div className={styles.loading}>
        <ArrowPathIcon width={40} className="animate-spin mx-auto mb-4 opacity-10" />
        <div style={{ fontWeight: 700 }}>กำลังโหลด...</div>
    </div>;

    if (!evaluation) return <div className={styles.loading}>ไม่พบข้อมูล</div>;

    const isLeader = evaluation.employee?._count?.subordinates > 0;

    return (
        <div className={styles.wrapper}>
            <div className={styles.wrap}>
                {/* ── HERO TITLE ── */}
                <div className={styles.hero}>
                    <h1 className={styles.heroH1}>ประเมินตนเอง (Self-Rating)</h1>
                    <button onClick={() => router.back()} className={styles.btnBack}>
                        <ChevronLeftIcon width={14} /> ย้อนกลับ
                    </button>
                </div>

                <div className={styles.guide}>
                    <InformationCircleIcon width={20} />
                    <span>กรุณากรอกผลงานและประเมินคะแนน (1-5) ตามเกณฑ์ที่กำหนด</span>
                </div>

                {/* ── SECTION 1: INFO ── */}
                <div className={styles.card}>
                    <div className={styles.sectionLabel}>
                        <div className={styles.dot} />
                        <span> ข้อมูลพนักงาน</span>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
                        <div style={{ width: 44, height: 44, borderRadius: '50%', background: '#FEE2E2', color: '#D93025', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                            <UserCircleIcon width={32} />
                        </div>
                        <div>
                            <div style={{ fontWeight: 800, fontSize: 16 }}>{evaluation.employee?.name}</div>
                            <div style={{ fontSize: 12, color: '#94A3B8' }}>{evaluation.emp_id} · {evaluation.employee?.job_positions?.title}</div>
                        </div>
                    </div>

                    <div className={styles.divider} />

                    <div className={styles.row}>
                        <div className={styles.inputGroup}>
                            <label>รอบการประเมิน (Session)</label>
                            <div style={{ fontSize: 15, fontWeight: 700, color: '#D93025' }}>
                                {evaluation.category === 'ANNUAL' ? (evaluation.session_name === 'Mid-Year' ? 'Mid-Year Assessment' : evaluation.session_name) : `ครั้งที่ ${evaluation.evaluation_no}`}
                                {evaluation.category === 'ANNUAL' && <span style={{ fontSize: 11, opacity: 0.7, marginLeft: 4 }}>({evaluation.year})</span>}
                            </div>
                        </div>
                        <div className={styles.inputGroup}>
                            <label>ช่วงเวลาประเมิน (Period)</label>
                            <div style={{ fontSize: 14, fontWeight: 700, color: '#1e293b' }}>
                                {(() => {
                                    const p = resolveEvalPeriodDates(evaluation);
                                    return `${formatDateThaiShort(p.start)} – ${formatDateThaiShort(p.end)}`;
                                })()}
                            </div>
                        </div>
                    </div>
                </div>

                <div className={styles.itemsList}>
                    {["KPI", "CORE_VALUE", "COMPETENCY"].map((sec) => {
                        const secItems = items.filter(it => it.section === sec);
                        if (secItems.length === 0) return null;

                        return (
                            <div key={sec}>
                                <div className={styles.sectionLabel} style={{ marginTop: 32, marginBottom: 16 }}>
                                    <div className={styles.dot} />
                                    <span style={{ textTransform: 'uppercase', letterSpacing: '0.5px' }}>
                                        {sec === "KPI" ? "ส่วนที่ 1 เป้าหมายการปฏิบัติงาน (Performance Objectives)" :
                                            sec === "CORE_VALUE" ? "ส่วนที่ 2 คุณลักษณะส่วนบุคคลตามค่านิยมของบริษัท (Personal Attributes According to Values)" :
                                                "ส่วนที่ 3 คุณลักษณะความเป็นผู้นำ (Leadership Qualities)"}
                                    </span>
                                </div>

                                {sec === "COMPETENCY" && !isLeader ? (
                                    <div className={styles.guide} style={{ marginBottom: 20, background: '#F8FAFC' }}>
                                        <InformationCircleIcon width={16} />
                                        <span>ในส่วนนี้ หัวหน้างานจะเป็นผู้ประเมินทักษะและความสามารถของคุณโดยตรง (เนื่องจากคุณไม่ได้อยู่ในตำแหน่งระดับบริหาร)</span>
                                    </div>
                                ) : (
                                    items.map((item, index) => {
                                        if (item.section !== sec) return null;
                                        return (
                                            <div key={item.id} className={styles.card}>
                                                <div className={styles.itemHeader}>
                                                    <div className={styles.itemTitle}>หัวข้อที่ {index + 1}: {item.objective}</div>
                                                    <div className={styles.weightBadge}>{item.weight}%</div>
                                                </div>

                                                <div className={styles.itemContent}>
                                                    {/* --- Locked Badge & HumanSoft Comparison for Attendance --- */}
                                                    {(item.objective.includes("มาสาย") || item.objective.includes("ลาป่วย") || item.objective.includes("ลากิจ")) && (() => {
                                                        const isLate = item.objective.includes("มาสาย");
                                                        const isSick = item.objective.includes("ลาป่วย");
                                                        const totalCnt = attendance ? (isLate ? attendance.latenessCount : isSick ? attendance.sickLeaveCount : attendance.personalLeaveCount) : 0;
                                                        const hsCnt = attendance ? (isLate ? attendance.hsLatenessCount : isSick ? attendance.hsSickLeaveCount : attendance.personalLeaveCount !== undefined ? attendance.hsPersonalLeaveCount : 0) : 0;
                                                        const localCnt = attendance ? (isLate ? attendance.localLatenessCount : isSick ? attendance.localSickLeaveCount : attendance.localPersonalLeaveCount) : 0;
                                                        const datesList: string[] = attendance ? (isLate ? attendance.lateDates : isSick ? attendance.sickLeaveDates : attendance.personalLeaveDates) || [] : [];

                                                        return (
                                                            <div style={{ marginBottom: 12 }}>
                                                                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
                                                                    <div className={styles.lockedBadge} style={{ marginBottom: 0 }}>
                                                                        <CheckBadgeIcon width={14} />
                                                                        <span>
                                                                            คะแนนคำนวณจากระบบอัตโนมัติ (Locked)
                                                                            {attendance && (
                                                                                <strong style={{ marginLeft: 8, color: '#ffffff' }}>
                                                                                    — สถิติรวม: {totalCnt} ครั้ง
                                                                                </strong>
                                                                            )}
                                                                        </span>
                                                                    </div>
                                                                    <button
                                                                        type="button"
                                                                        onClick={handleRefreshHumanSoft}
                                                                        disabled={syncingHs}
                                                                        style={{ display: 'inline-flex', alignItems: 'center', gap: 5, padding: '5px 10px', borderRadius: 8, border: '1px solid #cbd5e1', background: '#ffffff', color: '#334155', fontSize: 11, fontWeight: 700, cursor: syncingHs ? 'not-allowed' : 'pointer' }}
                                                                    >
                                                                        <ArrowPathIcon width={12} className={syncingHs ? "animate-spin" : ""} />
                                                                        <span>{syncingHs ? "กำลังเทียบ HumanSoft..." : "เทียบข้อมูล HumanSoft ล่าสุด"}</span>
                                                                    </button>
                                                                </div>

                                                                {attendance && (
                                                                    <div style={{ marginTop: 8, padding: '10px 12px', borderRadius: 10, background: '#f8fafc', border: '1px solid #e2e8f0', fontSize: 12, color: '#334155' }}>
                                                                        <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 12, fontWeight: 700 }}>
                                                                            <span style={{ color: attendance.humansoftConnected ? '#059669' : '#64748b' }}>
                                                                                ● {attendance.humansoftConnected ? "เชื่อมต่อ HumanSoft API แล้ว" : "ข้อมูลจากระบบเช็คอินเว็บ"}
                                                                            </span>
                                                                            {attendance.periodStart && attendance.periodEnd && (
                                                                                <span style={{ color: '#475569' }}>
                                                                                    ช่วงเวลา: <strong style={{ color: '#0f172a' }}>{formatDateThaiShort(attendance.periodStart)} – {formatDateThaiShort(attendance.periodEnd)}</strong>
                                                                                </span>
                                                                            )}
                                                                            <span>HumanSoft API: <strong style={{ color: '#0f172a' }}>{hsCnt ?? 0} ครั้ง</strong></span>
                                                                            <span>ระบบเว็บ (ก่อนเชื่อม/เพิ่มเติม): <strong style={{ color: '#0f172a' }}>{localCnt ?? 0} ครั้ง</strong></span>
                                                                        </div>
                                                                        {datesList.length > 0 && (
                                                                            <div style={{ marginTop: 4, fontSize: 11, color: '#64748b' }}>
                                                                                วันที่บันทึก ({datesList.length} วัน): {datesList.map(formatDateThaiShort).join(", ")}
                                                                            </div>
                                                                        )}
                                                                    </div>
                                                                )}
                                                            </div>
                                                        );
                                                    })()}

                                                    <div className={styles.indicatorBox}>
                                                        <div className={styles.indicatorLabel}>ตัวชี้วัด / เกณฑ์การพิจารณา:</div>
                                                        <div className={styles.indicatorVal}>{item.indicator}</div>
                                                    </div>

                                                    {/* --- Rubric Table --- */}
                                                    <div className={styles.rubricTable}>
                                                        <div className={styles.rubricTHead}>
                                                            <div>Rating 1</div>
                                                            <div>Rating 2</div>
                                                            <div>Rating 3</div>
                                                            <div>Rating 4</div>
                                                            <div>Rating 5</div>
                                                        </div>
                                                        <div className={styles.rubricTBody}>
                                                            <div>{item.target_1 || "-"}</div>
                                                            <div>{item.target_2 || "-"}</div>
                                                            <div>{item.target_3 || "-"}</div>
                                                            <div>{item.target_4 || "-"}</div>
                                                            <div>{item.target_5 || "-"}</div>
                                                        </div>
                                                    </div>

                                                    <div className={styles.inputGroup} style={{ marginTop: 20 }}>
                                                        <label>ระบุผลลัพธ์ที่ทำได้จริง (Performance Result)</label>
                                                        <textarea
                                                            rows={3}
                                                            value={item.result_description}
                                                            onChange={e => updateItem(index, "result_description", e.target.value)}
                                                            placeholder="อธิบายว่าคุณทำอะไรสำเร็จบ้างตามเป้าหมายนี้..."
                                                            disabled={item.objective.includes("มาสาย") || item.objective.includes("ลาป่วย") || item.objective.includes("ลากิจ")}
                                                        />
                                                    </div>

                                                    <div className={styles.scoreSection}>
                                                        <label>ประเมินตนเอง (คะแนน 1-5)</label>
                                                        <div className={styles.scoreButtons}>
                                                            {[1, 2, 3, 4, 5].map(s => (
                                                                <button
                                                                    key={s}
                                                                    className={`${styles.scoreBtn} ${item.employee_score === s ? styles.active : ""}`}
                                                                    onClick={() => {
                                                                        if (!(item.objective.includes("มาสาย") || item.objective.includes("ลาป่วย") || item.objective.includes("ลากิจ"))) {
                                                                            updateItem(index, "employee_score", s);
                                                                        }
                                                                    }}
                                                                    style={{
                                                                        opacity: (item.objective.includes("มาสาย") || item.objective.includes("ลาป่วย") || item.objective.includes("ลากิจ")) && item.employee_score !== s ? 0.4 : 1,
                                                                        cursor: (item.objective.includes("มาสาย") || item.objective.includes("ลาป่วย") || item.objective.includes("ลากิจ")) ? 'not-allowed' : 'pointer'
                                                                    }}
                                                                >
                                                                    {s}
                                                                </button>
                                                            ))}
                                                        </div>
                                                    </div>
                                                </div>
                                            </div>
                                        );
                                    })
                                )}
                            </div>
                        );
                    })}
                </div>

                {evaluation.category === "ANNUAL" && (
                    <div key="DEVELOPMENT">
                        <div className={styles.sectionLabel} style={{ marginTop: 32, marginBottom: 16 }}>
                            <div className={styles.dot} />
                            <span style={{ textTransform: 'uppercase', letterSpacing: '0.5px' }}>
                                ส่วนที่ 4 เป้าหมายการพัฒนาตนเอง  (Personal Development Goals)
                            </span>
                        </div>

                        {devItems.map((item, index) => (
                            <div key={index} className={styles.card}>
                                <div className={styles.itemHeader}>
                                    <div className={styles.itemTitle}>หัวข้อการพัฒนาที่ {index + 1}</div>
                                    <button onClick={() => removeDevItem(index)} className={styles.btnRemove}>
                                        <TrashIcon width={16} />
                                    </button>
                                </div>
                                <div className={styles.inputGroup}>
                                    <label>สิ่งที่จะพัฒนา</label>
                                    <input
                                        value={item.objective || ""}
                                        onChange={e => updateDevItem(index, "objective", e.target.value)}
                                        placeholder="เช่น พัฒนาการใช้ Excel..."
                                    />
                                </div>
                                <div className={styles.inputGroup}>
                                    <label>เป้าหมายและวิธีการพัฒนา</label>
                                    <textarea
                                        rows={2}
                                        value={item.indicator || ""}
                                        onChange={e => updateDevItem(index, "indicator", e.target.value)}
                                        placeholder="เช่น เพื่อพัฒนาเทคนิคต่างๆ โดยการเรียนรู้เพิ่มเติม..."
                                    />
                                </div>
                                <div className={styles.row}>
                                    <div className={styles.inputGroup}>
                                        <label>ระยะเวลาการพัฒนา</label>
                                        <input
                                            value={item.target_1 || ""}
                                            onChange={e => updateDevItem(index, "target_1", e.target.value)}
                                            placeholder="เช่น มกราคม - ธันวาคม 2568"
                                        />
                                    </div>
                                    <div className={styles.inputGroup}>
                                        <label>ผลการพัฒนา (Progress Report)</label>
                                        <input
                                            value={item.result_description || ""}
                                            onChange={e => updateDevItem(index, "result_description", e.target.value)}
                                            placeholder="ระบุความคืบหน้า..."
                                        />
                                    </div>
                                </div>
                            </div>
                        ))}

                        <button onClick={addDevItem} className={styles.btnAddFull} style={{ marginBottom: 32 }}>
                            <PlusIcon width={16} /> เพิ่มหัวข้อการพัฒนาตนเอง
                        </button>
                    </div>
                )}

                <div className={styles.card}>
                    <div className={styles.sectionLabel}>
                        <div className={styles.dot} />
                        <span> {evaluation.category === 'ANNUAL' ? "ข้อเสนอแนะเพิ่มเติม (Additional Remarks)" : "PART 4: แผนพัฒนาและข้อเสนอแนะ (Development & Remarks)"}</span>
                    </div>
                    <div className={styles.inputGroup}>
                        <label>{evaluation.category === 'ANNUAL' ? "ระบุข้อเสนอแนะต่อองค์กรและหัวหน้างาน" : "เป้าหมายในอาชีพของคุณ และสิ่งที่คุณต้องการพัฒนา (Career Goals & Development Needs)"}</label>
                        <textarea
                            rows={4}
                            value={comment}
                            onChange={e => setComment(e.target.value)}
                            placeholder="..."
                        />
                    </div>
                </div>

                <button
                    className={styles.btnSubmit}
                    onClick={handleSubmit}
                    disabled={submitting}
                >
                    {submitting ? "กำลังส่งข้อมูล..." : "ส่งผลการประเมินให้หัวหน้า"}
                </button>
            </div>
        </div>
    );
}

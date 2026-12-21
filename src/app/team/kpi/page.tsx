"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import {
    UserIcon,
    ArrowPathIcon,
    UserCircleIcon,
    PencilSquareIcon,
    CheckBadgeIcon,
    EyeIcon,
    AcademicCapIcon,
    UsersIcon,
    ArrowDownTrayIcon
} from "@heroicons/react/24/solid";
import styles from "./page.module.css";

interface KPIEvaluation {
    id: number;
    evaluation_no: number;
    status: string;
    total_supervisor_score: number | null;
    evaluation_date: string;
}

interface Subordinate {
    emp_id: string;
    name: string;
    hire_date: string | null;
    position: string;
    department: string;
    is_on_trial: boolean;
    is_primary_supervisor?: boolean;
    primary_supervisor_id?: string | null;
    primary_supervisor_name?: string | null;
    evaluations: any[];
    track_info: {
        probation: { next_round: number; due_date: string | null; unlock_date: string | null; is_unlocked: boolean };
        monthly: { next_round: number; due_date: string | null; unlock_date: string | null; is_unlocked: boolean };
        annual: { is_unlocked: boolean };
    };
}

export default function SupervisorKPIPage() {
    const [list, setList] = useState<Subordinate[]>([]);
    const [loading, setLoading] = useState(true);
    const [errorMsg, setErrorMsg] = useState<string | null>(null);
    const [activeTab, setActiveTab] = useState<'trial' | 'regular'>('trial');

    const currentMonth = new Date().getMonth() + 1;
    const currentYear = new Date().getFullYear();

    const refresh = async () => {
        setLoading(true);
        setErrorMsg(null);
        try {
            let res = await fetch("/api/team/kpi/employees", { cache: "no-store" });
            if (res.status === 404) {
                res = await fetch("/api/team/kpi", { cache: "no-store" });
            }

            const contentType = res.headers.get("content-type") || "";
            if (!contentType.includes("application/json")) {
                setErrorMsg(
                    res.status === 404
                        ? "ไม่พบ API ข้อมูล KPI (404) — กรุณารีสตาร์ทเซิร์ฟเวอร์ (npm run dev) หรือกดรีเฟรชอีกครั้ง"
                        : `เซิร์ฟเวอร์ตอบกลับผิดรูปแบบ (HTTP ${res.status})`
                );
                return;
            }

            const data = await res.json();
            if (!res.ok) {
                if (res.status === 401) {
                    window.location.href = "/";
                    return;
                }
                setErrorMsg(data?.message || data?.error || `ไม่สามารถโหลดข้อมูล KPI ได้ (HTTP ${res.status})`);
                return;
            }

            if (data.ok && Array.isArray(data.list)) {
                setList(data.list);
            }
        } catch (err: any) {
            setErrorMsg(err?.message || "ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์ได้");
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        refresh();
    }, []);

    const getStatusInfo = (status: string) => {
        switch (status) {
            case "draft": return { label: "ร่าง (ยังไม่ส่ง)", color: "#94a3b8", icon: <PencilSquareIcon width={14} /> };
            case "pending_employee": return { label: "รอพนักงานประเมิน", color: "#f59e0b", icon: <EyeIcon width={14} /> };
            case "pending_supervisor": return { label: "รอหัวหน้าประเมิน", color: "#3b82f6", icon: <CheckBadgeIcon width={14} /> };
            case "PENDING_APPROVAL":
            case "pending_approval": return { label: "รออนุมัติ", color: "#8b5cf6", icon: <CheckBadgeIcon width={14} /> };
            case "completed": return { label: "ประเมินเสร็จสิ้น", color: "#10b981", icon: <CheckBadgeIcon width={14} /> };
            default: return { label: status, color: "#94a3b8", icon: null };
        }
    };

    return (
        <div className={styles.wrapper}>
            <div className={styles.wrap}>
                {/* ── HERO TITLE ── */}
                <div className={styles.hero} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <div>
                        <h1 className={styles.heroH1}>จัดการ KPI รายบุคคล</h1>
                        <div className={styles.heroSubtitle}>นิยามเป้าหมายและประเมินผลสำหรับพนักงานในทีมของคุณ</div>
                    </div>
                    <button 
                        onClick={refresh} 
                        disabled={loading}
                        style={{ display: 'flex', alignItems: 'center', gap: '6px', padding: '8px 16px', background: 'white', border: '1px solid #e2e8f0', borderRadius: '8px', fontSize: '14px', fontWeight: 600, color: '#475569', cursor: loading ? 'not-allowed' : 'pointer', boxShadow: '0 1px 2px rgba(0,0,0,0.05)' }}
                    >
                        <ArrowPathIcon width={16} className={loading ? "animate-spin" : ""} /> รีเฟรช
                    </button>
                </div>

                {/* ── TABS ── */}
                <div className={styles.tabs}>
                    <div
                        className={`${styles.tab} ${activeTab === 'trial' ? styles.tabActive : ''}`}
                        onClick={() => setActiveTab('trial')}
                    >
                        <UsersIcon width={18} />
                        <span>พนักงานทดลองงาน</span>
                    </div>
                    <div
                        className={`${styles.tab} ${activeTab === 'regular' ? styles.tabActive : ''}`}
                        onClick={() => setActiveTab('regular')}
                    >
                        <AcademicCapIcon width={18} />
                        <span>พนักงานประจำ</span>
                    </div>
                </div>

                {errorMsg && (
                    <div style={{ marginBottom: 16, padding: "12px 16px", background: "#fef2f2", border: "1px solid #fecaca", borderRadius: 12, color: "#b91c1c", fontSize: 13, fontWeight: 600, display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
                        <span>{errorMsg}</span>
                        <button
                            type="button"
                            onClick={refresh}
                            style={{ padding: "6px 12px", background: "#dc2626", color: "#fff", border: "none", borderRadius: 8, fontSize: 12, fontWeight: 700, cursor: "pointer", whiteSpace: "nowrap" }}
                        >
                            ลองใหม่
                        </button>
                    </div>
                )}

                {loading ? (
                    <div className={styles.loadingContainer}>
                        <ArrowPathIcon width={40} className="animate-spin mx-auto mb-4 opacity-10" />
                        <div>กำลังรวบรวมข้อมูลพนักงาน...</div>
                    </div>
                ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                        {(() => {
                            const filtered = list.filter(e => activeTab === 'trial' ? e.is_on_trial : !e.is_on_trial);

                            if (filtered.length === 0) {
                                return (
                                    <div className={styles.emptyState}>
                                        <UserCircleIcon width={48} className="mx-auto mb-4 text-slate-300" />
                                        <h3 style={{ fontWeight: 700, color: "#475569" }}>
                                            {activeTab === 'trial' ? "ไม่พบพนักงานทดลองงาน" : "ไม่พบพนักงานประจำ"}
                                        </h3>
                                        <p style={{ fontSize: 13, color: "#94a3b8", marginTop: 4 }}>
                                            คุณไม่มีพนักงานในทีมกลุ่มนี้ที่ต้องจัดการ KPI
                                        </p>
                                    </div>
                                );
                            }

                            return (
                                <>
                                    <div className={styles.sectionLabel}>
                                        <div className={styles.dot} />
                                        <span>{activeTab === 'trial' ? 'Trial Period' : 'Regular Staff'} ({filtered.length})</span>
                                    </div>

                                    {filtered.map((emp, i) => {
                                        const renderTrack = (
                                            trackKey: 'PROBATION' | 'MONTHLY' | 'ANNUAL_MID' | 'ANNUAL_END',
                                            label: string,
                                            info: any
                                        ) => {
                                            const category = trackKey.startsWith('ANNUAL') ? 'ANNUAL' : trackKey;
                                            const targetSession =
                                                trackKey === 'ANNUAL_END'
                                                    ? 'Year-End Assessment'
                                                    : trackKey === 'ANNUAL_MID'
                                                        ? 'Mid-Year Assessment'
                                                        : null;

                                            let currentEval: any = null;
                                            if (trackKey === 'MONTHLY') {
                                                currentEval = emp.evaluations.find(ev =>
                                                    (ev as any).category === 'MONTHLY' &&
                                                    ev.year === currentYear &&
                                                    ev.evaluation_no === currentMonth
                                                );
                                            } else if (trackKey === 'ANNUAL_END') {
                                                currentEval = emp.evaluations.find(ev =>
                                                    (ev as any).category === 'ANNUAL' &&
                                                    ev.year === currentYear &&
                                                    String(ev.session_name || '').toLowerCase().includes('year-end')
                                                );
                                            } else if (trackKey === 'ANNUAL_MID') {
                                                currentEval = emp.evaluations.find(ev =>
                                                    (ev as any).category === 'ANNUAL' &&
                                                    ev.year === currentYear &&
                                                    (!ev.session_name || String(ev.session_name).toLowerCase().includes('mid-year'))
                                                );
                                            } else {
                                                // PROBATION
                                                currentEval = emp.evaluations.find(ev =>
                                                    (ev as any).category === 'PROBATION' &&
                                                    ev.status !== 'completed' &&
                                                    ev.status !== 'APPROVED'
                                                );
                                                if (!currentEval && !info.is_unlocked) {
                                                    currentEval = emp.evaluations.find(ev =>
                                                        (ev as any).category === 'PROBATION' &&
                                                        (ev.status === 'completed' || ev.status === 'APPROVED')
                                                    );
                                                }
                                            }

                                            const statusInfo = currentEval ? getStatusInfo(currentEval.status) : null;
                                            const isDone =
                                                currentEval?.status === 'completed' ||
                                                currentEval?.status === 'APPROVED';
                                            const isPendingApproval =
                                                currentEval?.status === 'PENDING_APPROVAL' ||
                                                currentEval?.status === 'pending_approval';

                                            const defineHref =
                                                trackKey === 'MONTHLY'
                                                    ? `/team/kpi/define/${emp.emp_id}?category=MONTHLY&round=${currentMonth}&year=${currentYear}`
                                                    : targetSession
                                                        ? `/team/kpi/define/${emp.emp_id}?category=ANNUAL&session=${encodeURIComponent(targetSession)}&year=${currentYear}`
                                                        : `/team/kpi/define/${emp.emp_id}?category=${category}`;

                                            const startBtnLabel =
                                                trackKey === 'ANNUAL_END'
                                                    ? 'เริ่มประเมินสิ้นปี'
                                                    : trackKey === 'ANNUAL_MID'
                                                        ? 'เริ่มประเมินครึ่งปี'
                                                        : 'เริ่มเป้าหมาย';

                                            return (
                                                <div className={styles.trackRow} key={trackKey}>
                                                    <div className={styles.trackMeta}>
                                                        <div className={styles.trackLabel}>{label}</div>
                                                        <div className={styles.trackVal}>
                                                            {currentEval ? (
                                                                <>
                                                                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                                                                        <span style={{ color: '#d93025', fontWeight: 800 }}>
                                                                            {trackKey === 'MONTHLY'
                                                                                ? `KPI เดือน ${currentEval.evaluation_no}/${currentEval.year || ''}`
                                                                                : category === 'ANNUAL'
                                                                                    ? `${currentEval.session_name || targetSession || 'Annual KPI'} (${currentEval.year || currentYear})`
                                                                                    : `ครั้งที่ ${currentEval.evaluation_no}`}
                                                                        </span>
                                                                        {statusInfo && (
                                                                            <div className={styles.statusBadgeSmall} style={{ backgroundColor: statusInfo.color + "15", color: statusInfo.color }}>
                                                                                {statusInfo.label}
                                                                            </div>
                                                                        )}
                                                                    </div>
                                                                    {trackKey === 'MONTHLY' && (
                                                                        <div style={{ fontSize: '10px', marginTop: '2px', opacity: 0.8, color: '#94a3b8' }}>
                                                                            {currentMonth === 12
                                                                                ? '(เปิดให้ประเมินรอบสิ้นปี เดือน 12)'
                                                                                : '(เปิดให้ประเมินวันที่ 20 ของทุกเดือน)'}
                                                                        </div>
                                                                    )}
                                                                </>
                                                            ) : (
                                                                <>
                                                                    <span style={{ color: '#94a3b8' }}>
                                                                        ยังไม่ได้เริ่ม
                                                                        {trackKey === 'MONTHLY'
                                                                            ? ` (เดือน ${info.next_round})`
                                                                            : trackKey === 'PROBATION'
                                                                                ? ` (ครั้งที่ ${info.next_round})`
                                                                                : trackKey === 'ANNUAL_END'
                                                                                    ? ` (สิ้นปี ${currentYear})`
                                                                                    : ` (ครึ่งปีแรก ${currentYear})`}
                                                                    </span>
                                                                    {trackKey === 'MONTHLY' && (
                                                                        <div style={{ fontSize: '10px', marginTop: '2px', opacity: 0.8, color: '#94a3b8' }}>
                                                                            {currentMonth === 12
                                                                                ? '(เปิดให้ประเมินรอบสิ้นปี เดือน 12)'
                                                                                : '(เปิดให้ประเมินวันที่ 20 ของทุกเดือน)'}
                                                                        </div>
                                                                    )}
                                                                </>
                                                            )}
                                                        </div>
                                                    </div>

                                                    <div className={styles.trackActions} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                                                        {currentEval && category === 'ANNUAL' && (
                                                            <a
                                                                href={`/api/admin/kpi/excel/${currentEval.id}`}
                                                                target="_blank"
                                                                rel="noopener noreferrer"
                                                                title="ดาวน์โหลด Excel รายบุคคล"
                                                                style={{
                                                                    display: 'inline-flex',
                                                                    alignItems: 'center',
                                                                    gap: 4,
                                                                    padding: '6px 10px',
                                                                    borderRadius: 8,
                                                                    background: '#ecfdf5',
                                                                    border: '1px solid #a7f3d0',
                                                                    color: '#059669',
                                                                    fontSize: 12,
                                                                    fontWeight: 700,
                                                                    textDecoration: 'none',
                                                                    whiteSpace: 'nowrap'
                                                                }}
                                                            >
                                                                <ArrowDownTrayIcon width={13} />
                                                                <span>Excel</span>
                                                            </a>
                                                        )}
                                                        {emp.is_primary_supervisor === false ? (
                                                            !currentEval ? (
                                                                <div className={styles.lockedHint}>
                                                                    รอหัวหน้าหลักเริ่มเป้าหมาย
                                                                </div>
                                                            ) : (
                                                                <>
                                                                    {currentEval.status === "pending_supervisor" && (
                                                                        <div className={styles.lockedHint}>
                                                                            รอหัวหน้าหลักประเมิน
                                                                        </div>
                                                                    )}
                                                                    <Link href={defineHref} className={styles.btnActionSecondary}>
                                                                        <EyeIcon width={14} /> <span>ดูข้อมูล</span>
                                                                    </Link>
                                                                </>
                                                            )
                                                        ) : !currentEval ? (
                                                            !info.is_unlocked ? (
                                                                <div className={styles.lockedHint}>
                                                                    เปิด {info.unlock_date ? new Date(info.unlock_date).toLocaleDateString("th-TH") : "-"}
                                                                </div>
                                                            ) : (
                                                                <Link href={defineHref} className={styles.btnActionPrimary}>
                                                                    <PencilSquareIcon width={14} />
                                                                    <span>{startBtnLabel}</span>
                                                                </Link>
                                                            )
                                                        ) : currentEval.status === "pending_supervisor" ? (
                                                            <Link href={`/team/kpi/evaluate/${currentEval.id}`} className={styles.btnActionEvaluate}>
                                                                <CheckBadgeIcon width={14} /> <span>ประเมิน</span>
                                                            </Link>
                                                        ) : isDone ? (
                                                            trackKey === 'PROBATION' && info.is_unlocked ? (
                                                                <Link href={defineHref} className={styles.btnActionPrimary}>
                                                                    <PencilSquareIcon width={14} />
                                                                    <span>{startBtnLabel}</span>
                                                                </Link>
                                                            ) : (
                                                                <Link href={defineHref} className={styles.btnActionDone}>
                                                                    <CheckBadgeIcon width={14} />
                                                                    <span>เสร็จสิ้น</span>
                                                                </Link>
                                                            )
                                                        ) : isPendingApproval ? (
                                                            <Link href={defineHref} className={styles.btnActionSecondary}>
                                                                <EyeIcon width={14} /> <span>ดูข้อมูล</span>
                                                            </Link>
                                                        ) : (
                                                            <Link href={defineHref} className={styles.btnActionSecondary}>
                                                                <EyeIcon width={14} /> <span>ดู/แก้</span>
                                                            </Link>
                                                        )}
                                                    </div>
                                                </div>
                                            );
                                        };

                                        const hasMidYearThisYear = emp.evaluations.some(
                                            ev =>
                                                (ev as any).category === 'ANNUAL' &&
                                                ev.year === currentYear &&
                                                (!ev.session_name || String(ev.session_name).toLowerCase().includes('mid-year'))
                                        );

                                        return (
                                            <div key={emp.emp_id} className={styles.card} style={{ animationDelay: `${i * 0.05}s` }}>
                                                <div className={styles.empHeader}>
                                                    <div className={styles.avatar}>
                                                        <UserIcon width={24} />
                                                    </div>
                                                    <div style={{ flex: 1 }}>
                                                        <div className={styles.empName} style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                                                            <span>{emp.name}</span>
                                                            {emp.is_primary_supervisor === false && (
                                                                <span
                                                                    style={{
                                                                        fontSize: 11,
                                                                        fontWeight: 700,
                                                                        padding: '2px 8px',
                                                                        borderRadius: 999,
                                                                        background: '#fef3c7',
                                                                        color: '#b45309',
                                                                        border: '1px solid #fcd34d'
                                                                    }}
                                                                >
                                                                    ผู้ประเมินร่วม • หัวหน้าหลัก: {emp.primary_supervisor_name || emp.primary_supervisor_id || "-"}
                                                                </span>
                                                            )}
                                                        </div>
                                                        <div className={styles.empDetails}>
                                                            {emp.emp_id} · {emp.position} · {emp.department}
                                                            {emp.hire_date && <span style={{ marginLeft: 8, opacity: 0.7 }}>เริ่มงาน: {new Date(emp.hire_date).toLocaleDateString("th-TH")}</span>}
                                                        </div>
                                                    </div>
                                                </div>

                                                <div className={styles.tracksContainer}>
                                                    {activeTab === 'trial' ? (
                                                        <>
                                                            {renderTrack('PROBATION', 'ประเมินผลทดลองงาน', emp.track_info.probation)}
                                                            {/* History for KPI Rounds */}
                                                            {emp.evaluations.filter(ev => ev.category === 'PROBATION' && (ev.status === 'completed' || ev.status === 'APPROVED')).length > 0 && (
                                                                <div className={styles.historyContainer}>
                                                                    <div className={styles.historyTitle}>ประวัติ KPI ที่ผ่านมา:</div>
                                                                    <div className={styles.historyGrid}>
                                                                        {[1, 2, 3].map(round => {
                                                                            const hist = emp.evaluations.find(ev => ev.category === 'PROBATION' && ev.evaluation_no === round);
                                                                            if (!hist) return null;
                                                                            
                                                                            const hire = new Date(emp.hire_date!);
                                                                            const target = new Date(hire);
                                                                            target.setDate(hire.getDate() + (round * 30));
                                                                            const actual = new Date(hist.evaluation_date);
                                                                            const diff = Math.floor((actual.getTime() - target.getTime()) / (1000 * 60 * 60 * 24));
                                                                            const isDelayed = diff > 0;

                                                                            return (
                                                                                <div key={round} className={styles.historyTag}>
                                                                                    <span className={styles.tagRound}>ครั้งที่ {round}</span>
                                                                                    <span className={isDelayed ? styles.tagDelayed : styles.tagNormal}>
                                                                                        {isDelayed ? `ล่าช้า ${diff} วัน` : 'ปกติ'}
                                                                                    </span>
                                                                                </div>
                                                                            );
                                                                        })}
                                                                    </div>
                                                                </div>
                                                            )}
                                                        </>
                                                    ) : (
                                                        <>
                                                            {renderTrack('MONTHLY', 'ประเมินผลการทำงานรายเดือน', emp.track_info.monthly)}
                                                            {(hasMidYearThisYear || currentMonth <= 6) && (
                                                                <>
                                                                    <div style={{ borderTop: '1px dashed #f1f5f9', margin: '4px 0' }} />
                                                                    {renderTrack('ANNUAL_MID', 'ประเมินครึ่งปีแรก (Mid-Year)', emp.track_info.annual)}
                                                                </>
                                                            )}
                                                            <div style={{ borderTop: '1px dashed #f1f5f9', margin: '4px 0' }} />
                                                            {renderTrack('ANNUAL_END', 'ประเมินสิ้นปี / ปรับเงินเดือน (Year-End)', emp.track_info.annual)}
                                                        </>
                                                    )}
                                                </div>
                                            </div>
                                        );
                                    })}
                                </>
                            );
                        })()}
                    </div>
                )}
            </div>
        </div>
    );
}

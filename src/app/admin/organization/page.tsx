"use client";

import { useState, useEffect, useMemo, useRef, useCallback } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import styles from "./page.module.css";
import Link from "next/link";
import { 
    PlusIcon, PencilIcon, TrashIcon, 
    ChartBarIcon, ListBulletIcon,
    BriefcaseIcon, UserGroupIcon, BuildingOffice2Icon,
    CheckCircleIcon, XCircleIcon, XMarkIcon,
    MagnifyingGlassPlusIcon, MagnifyingGlassMinusIcon, 
    ArrowsPointingOutIcon, ArrowDownTrayIcon,
    ArrowLeftIcon
} from "@heroicons/react/24/outline";
import { toPng } from 'html-to-image';

type DeptLayer = {
    id: number;
    name: string;
    _count: { departments: number };
};

type SectionLayer = {
    id: number;
    name: string;
    division_id: number | null;
};

type JobPosition = {
    id: number;
    department_id: number | null;
    parent_id: number | null;
    title: string;
    node_type: string | null;
    is_ot_eligible: boolean;
    departments?: SectionLayer & { divisions?: DeptLayer };
    employees: { 
        name: string; 
        emp_id: string;
        supervisor_id?: string | null;
        is_on_trial?: boolean;
        salary_type?: string | null;
        branches?: { name: string } | null;
    }[];
};

export default function OrganizationPage() {
    const queryClient = useQueryClient();
    const { data: orgData, isLoading: loading, refetch: reload } = useQuery({
        queryKey: ['admin-organization'],
        retry: false,
        queryFn: async () => {
            const [divRes, deptRes, posRes, branchRes] = await Promise.all([
                fetch("/api/admin/organization/divisions", { cache: "no-store" }),
                fetch("/api/admin/organization/departments", { cache: "no-store" }),
                fetch("/api/admin/organization/positions", { cache: "no-store" }),
                fetch("/api/admin/branches", { cache: "no-store" })
            ]);
            if ([divRes, deptRes, posRes, branchRes].some((r) => r.status === 401)) {
                if (typeof window !== "undefined") {
                    const nextTarget = `${window.location.pathname}${window.location.search || ""}`;
                    window.location.replace(`/admin/login?next=${encodeURIComponent(nextTarget)}`);
                }
                throw new Error("UNAUTHORIZED");
            }
            const [divData, deptData, posData, branchData] = await Promise.all([
                divRes.json(), deptRes.json(), posRes.json(), branchRes.json()
            ]);
            return {
                deptLayers: (divData.list || []) as DeptLayer[],
                secLayers: (deptData.list || []) as SectionLayer[],
                positions: (posData.list || []) as JobPosition[],
                branches: (branchData.list || []) as { id: string; name: string }[]
            };
        }
    });

    const deptLayers = orgData?.deptLayers || [];
    const secLayers = orgData?.secLayers || [];
    const positions = orgData?.positions || [];
    const branches = orgData?.branches || [];
    const [viewMode, setViewMode] = useState<"table" | "flowchart">("table");

    // Charts & Viewport State
    const [zoom, setZoom] = useState(1);
    const [offsets, setOffsets] = useState<{ [key: string]: { x: number, y: number } }>({});
    const chartRef = useRef<HTMLDivElement>(null);
    const viewportRef = useRef<HTMLDivElement>(null);

    // Panning state
    const [isDragging, setIsDragging] = useState(false);
    const [startX, setStartX] = useState(0);
    const [startY, setStartY] = useState(0);
    const [scrollLeft, setScrollLeft] = useState(0);
    const [scrollTop, setScrollTop] = useState(0);

    const handleMouseDown = (e: React.MouseEvent) => {
        if (!viewportRef.current) return;
        setIsDragging(true);
        setStartX(e.pageX - viewportRef.current.offsetLeft);
        setStartY(e.pageY - viewportRef.current.offsetTop);
        setScrollLeft(viewportRef.current.scrollLeft);
        setScrollTop(viewportRef.current.scrollTop);
    };

    const handleMouseLeave = () => setIsDragging(false);
    const handleMouseUp = () => setIsDragging(false);

    const handleMouseMove = (e: React.MouseEvent) => {
        if (!isDragging || !viewportRef.current) return;
        e.preventDefault();
        const x = e.pageX - viewportRef.current.offsetLeft;
        const y = e.pageY - viewportRef.current.offsetTop;
        const walkX = (x - startX) * 1.5;
        const walkY = (y - startY) * 1.5;
        viewportRef.current.scrollLeft = scrollLeft - walkX;
        viewportRef.current.scrollTop = scrollTop - walkY;
    };

    // INFOGRAPHIC FILTERING
    const boardNodes = useMemo(() => {
        return positions.filter(p => p.node_type === 'executive' && !p.parent_id)
            .flatMap(p => p.employees.map(e => ({ ...p, employee: e })));
    }, [positions]);

    const ceoNode = useMemo(() => {
        // Find executive who reports to board, or top executive if no board
        const execs = positions.filter(p => p.node_type === 'executive' && p.parent_id);
        if (execs.length === 0) return null;
        const p = execs[0];
        return p.employees.map(e => ({ ...p, employee: e }))[0];
    }, [positions]);

    const staffPositions = useMemo(() => positions.filter(p => p.node_type !== 'executive'), [positions]);
    
    // Assign colors to departments
    const getDeptColor = (index: number) => {
        const colors = ['#0d9488', '#7c3aed', '#059669', '#ea580c', '#2563eb', '#e11d48'];
        return colors[index % colors.length];
    };

    // --- Card Rendering Helper (Standardized for Executive & Engineering) ---
    function renderApexCard(node: {pos: any, emp: any} | null, isManager = true, customAccent?: string) {
        if (!node) return null;
        const { pos, emp } = node;
        const accent = customAccent || '#dc2626'; // Default Executive Red
        return (
            <div className={`${styles.staffCard} ${isManager ? styles.staffCardHead : ''}`} style={{'--accent': accent} as any}>
                {emp ? (
                    <>
                        <div className={styles.staffIcon} style={{background: accent, color: 'white'}}>
                            {emp.name.charAt(0)}
                        </div>
                        <div className={styles.staffInfo}>
                            <div className={styles.staffPosition}>{pos.title}</div>
                            <div className={styles.staffName}>{emp.name}</div>
                        </div>
                    </>
                ) : (
                    <>
                        <div className={styles.vacantIcon}>?</div>
                        <div className={styles.staffInfo}>
                            <div className={styles.staffPosition}>{pos.title}</div>
                            <div className={styles.staffName} style={{color: '#ef4444', fontWeight: 900}}>VACANT</div>
                        </div>
                    </>
                )}
            </div>
        );
    }


    const [selectedDeptId, setSelectedDeptId] = useState<number | null>(null);
    const [selectedSecId, setSelectedSecId] = useState<number | null>(null);

    const filteredSections = useMemo(() => {
        if (!selectedDeptId) return secLayers;
        return secLayers.filter(s => s.division_id === selectedDeptId);
    }, [secLayers, selectedDeptId]);

    const filteredPositions = useMemo(() => {
        let list = positions;
        if (selectedSecId) list = list.filter(p => p.department_id === selectedSecId);
        else if (selectedDeptId) list = list.filter(p => p.departments?.division_id === selectedDeptId);
        return list;
    }, [positions, selectedDeptId, selectedSecId]);

    // Modals
    const [deptModal, setDeptModal] = useState({ open: false, isEdit: false, id: 0, name: "" });
    const [secModal, setSecModal] = useState({ open: false, isEdit: false, id: 0, name: "", division_id: 0 });
    const [posModal, setPosModal] = useState({ 
        open: false, isEdit: false, id: 0, 
        department_id: 0, parent_id: 0, 
        title: "", node_type: "staff", 
        is_ot_eligible: true 
    });

    // Handled by useQuery

    // AUTO-CENTER ON VIEW CHANGE
    useEffect(() => {
        if (viewMode === 'flowchart' && viewportRef.current) {
            const v = viewportRef.current;
            v.scrollLeft = (v.scrollWidth - v.clientWidth) / 2;
        }
    }, [viewMode]);

    // COORDINATE CALCULATION
    const refreshCoordinates = useCallback(() => {
        if (!chartRef.current) return;
        const nodes = chartRef.current.querySelectorAll('[data-node-id]');
        const containerRect = chartRef.current.getBoundingClientRect();
        const newOffsets: { [key: string]: { x: number, y: number } } = {};
        
        nodes.forEach((node) => {
            const id = node.getAttribute('data-node-id');
            if (!id) return;
            const rect = node.getBoundingClientRect();
            newOffsets[id] = {
                x: (rect.left + rect.width / 2 - containerRect.left) / zoom,
                y: (rect.top + rect.height / 2 - containerRect.top) / zoom
            };
        });
        setOffsets(newOffsets);
    }, [zoom]);

    useEffect(() => {
        if (viewMode === 'flowchart' && !loading) {
            // Need a tiny delay for CSS transition/rendering to settle
            const timer = setTimeout(refreshCoordinates, 500);
            return () => clearTimeout(timer);
        }
    }, [viewMode, loading, zoom, refreshCoordinates, filteredPositions]);

    // DOWNLOAD FEATURE
    const downloadChart = async () => {
        if (!chartRef.current) return;
        try {
            const dataUrl = await toPng(chartRef.current, { backgroundColor: '#f8fafc', quality: 0.95 });
            const link = document.createElement('a');
            link.download = `OrgChart_${new Date().toISOString().split('T')[0]}.png`;
            link.href = dataUrl;
            link.click();
        } catch (err) { alert("Download failed"); }
    };

    function handleAuthExpired(status: number): boolean {
        if (status === 401 && typeof window !== "undefined") {
            const nextTarget = `${window.location.pathname}${window.location.search || ""}`;
            window.location.replace(`/admin/login?next=${encodeURIComponent(nextTarget)}`);
            return true;
        }
        return false;
    }

    /* Actions... */
    async function saveDept(e: React.FormEvent) {
        e.preventDefault();
        const res = await fetch("/api/admin/organization/divisions", {
            method: deptModal.isEdit ? "PUT" : "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(deptModal)
        });
        if (handleAuthExpired(res.status)) return;
        if (res.ok) { setDeptModal({ open: false, isEdit: false, id: 0, name: "" }); queryClient.invalidateQueries({ queryKey: ['admin-organization'] }); }
    }
    // ... other save functions (omitted for space, assume same as before)
    async function saveSec(e: React.FormEvent) {
        e.preventDefault();
        const res = await fetch("/api/admin/organization/departments", {
            method: secModal.isEdit ? "PUT" : "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(secModal)
        });
        if (handleAuthExpired(res.status)) return;
        if (res.ok) { setSecModal({ open: false, id: 0, name: "", division_id: 0, isEdit: false }); queryClient.invalidateQueries({ queryKey: ['admin-organization'] }); }
    }
    async function savePos(e: React.FormEvent) {
        e.preventDefault();
        const res = await fetch("/api/admin/organization/positions", {
            method: posModal.isEdit ? "PUT" : "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(posModal)
        });
        if (handleAuthExpired(res.status)) return;
        if (res.ok) { setPosModal({ ...posModal, open: false }); queryClient.invalidateQueries({ queryKey: ['admin-organization'] }); }
    }
    async function deleteItem(type: 'dept'|'sec'|'pos', id: number) {
        if (!confirm("Are you sure?")) return;
        const endpoint = type === 'dept' ? '/api/admin/organization/divisions' : (type === 'sec' ? '/api/admin/organization/departments' : '/api/admin/organization/positions');
        const res = await fetch(endpoint, { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id }) });
        if (handleAuthExpired(res.status)) return;
        if (res.ok) queryClient.invalidateQueries({ queryKey: ['admin-organization'] });
    }

    if (loading) return <div className={styles.loading}>Generating Premium Chart...</div>;

    return (
        <div className={styles.page}>
            <div className={styles.header}>
                <div>
                    <h1 className={styles.title}>โครงสร้างองค์กร (Organization Structure)</h1>
                    <p className={styles.subtitle}>ระบบแผนผังอัจฉริยะ: <b>Grand Scale & Structural Mapping</b></p>
                </div>
                <div className={styles.viewSelector}>
                   <button className={viewMode === 'table' ? styles.btnActive : ''} onClick={() => setViewMode('table')}><ListBulletIcon style={{width: 20}} /> การจัดการ</button>
                   <button className={viewMode === 'flowchart' ? styles.btnActive : ''} onClick={() => setViewMode('flowchart')}><ChartBarIcon style={{width: 20}} /> ผังองค์กร</button>
                </div>
            </div>

            {viewMode === "table" ? (
                <div className={styles.grid}>
                    {/* (Standard Table UI Omitted for brevity, assume UI remains from previous step) */}
                    <div className={styles.card}>
                        <div className={styles.cardHead}>
                            <div className={styles.cardTitle}>ฝ่าย (Departments)</div>
                            <button className={styles.btnRed} onClick={() => setDeptModal({ open: true, isEdit: false, id: 0, name: "" })}><PlusIcon style={{width: 14}} /> เพิ่มฝ่าย</button>
                        </div>
                        <div className={styles.tableArea}>
                            <table className={styles.table}>
                                <tbody>
                                    {deptLayers.map(d => (
                                        <tr key={d.id} className={selectedDeptId === d.id ? styles.activeRow : ''} onClick={() => setSelectedDeptId(selectedDeptId === d.id ? null : d.id)}>
                                            <td className={styles.bold}>{d.name}</td>
                                            <td className={styles.tdRight}>
                                                <div className={styles.tdActions}>
                                                    <button className={styles.miniBtn} onClick={(e) => { e.stopPropagation(); setDeptModal({ open: true, isEdit: true, id: d.id, name: d.name }); }}><PencilIcon style={{width: 12}}/></button>
                                                    <button className={styles.miniBtnDel} onClick={(e) => { e.stopPropagation(); deleteItem('dept', d.id); }}><TrashIcon style={{width: 12}}/></button>
                                                </div>
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    </div>
                     <div className={styles.card}>
                        <div className={styles.cardHead}>
                            <div className={styles.cardTitle}>แผนก (Sections)</div>
                            <button className={styles.btnRed} onClick={() => setSecModal({ open: true, isEdit: false, id: 0, name: "", division_id: selectedDeptId || 0 })}><PlusIcon style={{width: 14}} /> เพิ่มแผนก</button>
                        </div>
                        <div className={styles.tableArea}>
                            <table className={styles.table}>
                                <tbody>
                                    {filteredSections.map(s => (
                                        <tr key={s.id} className={selectedSecId === s.id ? styles.activeRow : ''} onClick={() => setSelectedSecId(selectedSecId === s.id ? null : s.id)}>
                                            <td className={styles.bold}>{s.name}</td>
                                            <td className={styles.tdRight}>
                                                <div className={styles.tdActions}>
                                                    <button className={styles.miniBtn} onClick={(e) => { e.stopPropagation(); setSecModal({ open: true, isEdit: true, id: s.id, name: s.name, division_id: s.division_id || 0 }); }}><PencilIcon style={{width: 12}}/></button>
                                                    <button className={styles.miniBtnDel} onClick={(e) => { e.stopPropagation(); deleteItem('sec', s.id); }}><TrashIcon style={{width: 12}}/></button>
                                                </div>
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    </div>
                    <div className={`${styles.card} ${styles.cardFull}`}>
                        <div className={styles.cardHead}>
                            <div className={styles.cardTitle}>ตำแหน่งงาน (ทั้งหมด)</div>
                            <button className={styles.btnRed} onClick={() => setPosModal({ ...posModal, open: true, isEdit: false, department_id: selectedSecId || 0 })}><PlusIcon style={{width: 14}} /> เพิ่มตำแหน่ง</button>
                        </div>
                        <div className={styles.tableArea}>
                            <table className={styles.table}>
                                <tbody>
                                    {filteredPositions.map(p => (
                                        <tr key={p.id}>
                                            <td className={styles.bold}>{p.title}</td>
                                            <td>{p.departments?.name || "Executive"}</td>
                                            <td>
                                                <div>{p.employees[0]?.name || "ว่าง"}</div>
                                                {p.employees[0]?.branches?.name && (
                                                    <div className={styles.miniLocation}>{p.employees[0].branches.name}</div>
                                                )}
                                            </td>
                                            <td className={styles.tdRight}>
                                                <div className={styles.tdActions}>
                                                    <button className={styles.miniBtn} onClick={() => setPosModal({ 
                                                        open: true, 
                                                        isEdit: true, 
                                                        id: p.id,
                                                        title: p.title,
                                                        node_type: p.node_type || "staff", 
                                                        is_ot_eligible: p.is_ot_eligible,
                                                        department_id: p.department_id || 0, 
                                                        parent_id: p.parent_id || 0 
                                                     })}><PencilIcon style={{width: 12}}/></button>
                                                    <button className={styles.miniBtnDel} onClick={() => deleteItem('pos', p.id)}><TrashIcon style={{width: 12}}/></button>
                                                </div>
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    </div>
                </div>
            ) : (
                <div className={styles.canvasContainer}>
                    {/* CONTROLS */}
                    <div className={styles.canvasControls}>
                        <button onClick={() => setZoom(Math.max(0.3, zoom - 0.1))}><MagnifyingGlassMinusIcon style={{width: 18}} /></button>
                        <span className={styles.zoomText}>{Math.round(zoom * 100)}%</span>
                        <button onClick={() => setZoom(Math.min(2, zoom + 0.1))}><MagnifyingGlassPlusIcon style={{width: 18}} /></button>
                        <button onClick={() => setZoom(1)}><ArrowsPointingOutIcon style={{width: 18}} /></button>
                        <div className={styles.divider} />
                        <button className={styles.btnDownload} onClick={downloadChart}><ArrowDownTrayIcon style={{width: 18}} /> Download PNG</button>
                    </div>

                    {/* CHART VIEWPORT */}
                    <div 
                        className={`${styles.viewport} ${isDragging ? styles.grabbing : ''}`}
                        ref={viewportRef}
                        onMouseDown={handleMouseDown}
                        onMouseMove={handleMouseMove}
                        onMouseUp={handleMouseUp}
                        onMouseLeave={handleMouseLeave}
                    >
                        <div 
                            className={styles.chartWrapper} 
                            ref={chartRef}
                            style={{ transform: `scale(${zoom})`, transformOrigin: 'top center' }}
                        >
                            {/* SVG LAYER FOR COMMAND HIERARCHY LINES */}
                            <svg className={styles.svgOverlay}>
                                {positions.flatMap(p => p.employees).map(emp => {
                                    if (!emp?.supervisor_id) return null;
                                    
                                    // Find node ID of supervisor (could be anywhere in the chart)
                                    const supervisorNodeId = `emp-${emp.supervisor_id}`;
                                    const subordinateNodeId = `emp-${emp.emp_id}`;
                                    
                                    if (!offsets[supervisorNodeId] || !offsets[subordinateNodeId]) return null;
                                    const start = offsets[supervisorNodeId];
                                    const end = offsets[subordinateNodeId];
                                    
                                    // Calculate Orthogonal elbow path
                                    const midY = start.y + (end.y - start.y) * 0.5;
                                    const path = `M ${start.x} ${start.y} L ${start.x} ${midY} L ${end.x} ${midY} L ${end.x} ${end.y}`;
                                    
                                    return (
                                        <g key={`link-${emp.emp_id}`}>
                                            <path 
                                                d={path} 
                                                className={styles.connectorLine} 
                                                fill="none" 
                                            />
                                            <circle cx={end.x} cy={midY} r="3" fill="#cbd5e1" />
                                        </g>
                                    );
                                })}
                            </svg>

                            {/* NODES LAYER: TERA ORG CHART TREE */}
                            <div className={styles.infoTree}>
                                
                                {/* 1. EXECUTIVE CHAIN: MD → Asst MD → Side Roles */}
                                {(() => {
                                    // 1. MD: Find Mr. Teerawat (by name/ID) OR the top Managing Director title
                                    const mdPos = positions.find(p => p.employees.some(e => e.name.includes('ธีรวัฒน์') || e.emp_id === 'TE63001')) ||
                                                  positions.find(p => p.title.toLowerCase().includes('managing director') && !p.title.toLowerCase().includes('asst'));
                                    
                                    // 2. Asst MD: Find Mrs. Penchan (by name/ID) OR the Asst Managing Director title
                                    // Ensure it's DIFFERENT from the MD position found above
                                    const asstMdPos = positions.find(p => p.id !== mdPos?.id && p.employees.some(e => e.name.includes('เพ็ญจันทร์') || e.emp_id === 'TP62010')) ||
                                                      positions.find(p => p.id !== mdPos?.id && p.title.toLowerCase().includes('managing director') && p.title.toLowerCase().includes('asst'));
                                    
                                    const mdNode = mdPos ? { pos: mdPos, emp: mdPos.employees.find(e => e.name.includes('ธีรวัฒน์')) || mdPos.employees[0] || null } : null;
                                    const asstMdNode = asstMdPos ? { pos: asstMdPos, emp: asstMdPos.employees.find(e => e.name.includes('เพ็ญจันทร์')) || asstMdPos.employees[0] || null } : null;

                                    const secretaryPos = positions.find(p => p.title.toLowerCase().includes('secretary'));
                                    const secretaryNode = secretaryPos ? { pos: secretaryPos, emp: secretaryPos.employees[0] || null } : null;
                                    
                                    const safetyPos = positions.find(p => p.title.toLowerCase().includes('safety'));
                                    const safetyNode = safetyPos ? { pos: safetyPos, emp: safetyPos.employees[0] || null } : null;

                                    const accent = '#dc2626'; // Executive Red



                                    return (
                                        <div className={styles.execChain}>
                                            {/* TOP: MD */}
                                            <div className={styles.execNode} data-node-id={mdNode?.emp ? `emp-${mdNode.emp.emp_id}` : 'md-vacant'}>
                                                {renderApexCard(mdNode)}
                                            </div>

                                            <div className={styles.vLine} />

                                            {/* CENTER: ASST MD */}
                                            <div className={styles.execNode} data-node-id={asstMdNode?.emp ? `emp-${asstMdNode.emp.emp_id}` : 'asst-vacant'}>
                                                {renderApexCard(asstMdNode)}
                                            </div>

                                            {/* BOTTOM: SIDE BRANCHES */}
                                            <div className={styles.apexLateralRow}>
                                                <div className={styles.sideBranchLeft}>
                                                    {renderApexCard(secretaryNode)}
                                                    <div className={styles.sideLineDashed} />
                                                </div>

                                                <div className={styles.vLineShort} />

                                                <div className={styles.sideBranchRight}>
                                                    <div className={styles.sideLineDashed} />
                                                    {renderApexCard(safetyNode)}
                                                </div>
                                            </div>
                                        </div>
                                    );
                                })()}

                                {/* 2. HORIZONTAL BUS LINE → DIVISION COLUMNS */}
                                <div className={styles.hBusLine} />
                                <div className={styles.divisionRow}>
                                    {deptLayers.map((div, dIdx) => {
                                        // All positions in this division, excluding Dept 18 (Engineering Management) which is handled at division level if needed
                                        const allDivPositions = staffPositions.filter(p => 
                                            p.departments?.division_id === div.id
                                        );
                                        if (allDivPositions.length === 0) return null;
                                        const accent = getDeptColor(dIdx);

                                        // Nodes representing either an employee in a position or a vacant position
                                        const allDivNodes = allDivPositions.flatMap(p => {
                                            if (p.employees.length === 0) {
                                                return [{ pos: p, emp: null as any }];
                                            }
                                            return p.employees.map(e => ({ pos: p, emp: e }));
                                        });
                                        
                                        // Division head = someone whose emp_id is referenced as supervisor_id by others in this division
                                        // Specific Override: Ms. Natthinee (TE65001) is the overseer for Sales & Marketing
                                        const divHeadCandidates = allDivNodes.filter(({ emp }) => 
                                            emp && (emp.emp_id === 'TE65001' || allDivNodes.some(other => other.emp?.supervisor_id === emp.emp_id))
                                        );
                                        const divHead = divHeadCandidates.find(n => n.emp?.emp_id === 'TE65001') || divHeadCandidates[0];

                                        // Remaining nodes (exclude div head)
                                        const remainingNodes = allDivNodes.filter(({ emp }) => 
                                            !emp || emp.emp_id !== divHead?.emp?.emp_id
                                        );

                                        // Group remaining by department (secLayers)
                                        const departments = secLayers
                                            .filter(s => s.division_id === div.id && s.id !== 8)
                                            .map(dept => {
                                                const deptNodes = remainingNodes.filter(({ pos }) => pos.department_id === dept.id);
                                                if (deptNodes.length === 0) return null;

                                                // Sort: department head first
                                                const sorted = [...deptNodes].sort((a, b) => {
                                                    const getRank = (p: JobPosition) => {
                                                        const t = p.title.toLowerCase();
                                                        const isAsst = t.includes('asst') || t.includes('assistant') || t.includes('รอง') || t.includes('as.') || t.includes('ast');
                                                        if (t.includes('mgr') || t.includes('manager') || t.includes('ผู้จัดการ')) {
                                                            return isAsst ? 2.5 : 3;
                                                        }
                                                        if (t.includes('head') || t.includes('หัวหน้า')) return 2;
                                                        if (t.includes('sup')) return 1;
                                                        return 0;
                                                    };
                                                    const rA = getRank(a.pos);
                                                    const rB = getRank(b.pos);
                                                    if (rA !== rB) return rB - rA;

                                                    const isASup = a.emp && deptNodes.some(other => other.emp?.supervisor_id === a.emp.emp_id);
                                                    const isBSup = b.emp && deptNodes.some(other => other.emp?.supervisor_id === b.emp.emp_id);
                                                    return (isBSup ? 1 : 0) - (isASup ? 1 : 0);
                                                });

                                                return { dept, nodes: sorted };
                                            })
                                            .filter(Boolean) as { dept: SectionLayer; nodes: { pos: JobPosition; emp: any | null }[] }[];

                                        return (
                                            <div key={div.id} className={styles.divColumn}>
                                                {/* Division Header (Hidden for Management) */}
                                                {div.id !== 1 && (
                                                    <div className={styles.divHeader} style={{background: accent}}>
                                                        <div className={styles.divHeaderTitle}>{div.name}</div>
                                                    </div>
                                                )}

                                                {/* Division Head Employee */}
                                                {divHead && (
                                                    <div className={styles.divHeadCard} data-node-id={`emp-${divHead.emp.emp_id}`}>
                                                        <div className={styles.divHeadContent} style={{borderColor: accent}}>
                                                            <div className={styles.glossyIcon} style={{background: accent}}>
                                                                {divHead.emp.name?.charAt(0)}
                                                            </div>
                                                            <div className={styles.glossyText}>
                                                                <div className={styles.glossyTitle}>{divHead.pos.title}</div>
                                                                <div className={styles.glossyName}>{divHead.emp.name}</div>
                                                            </div>
                                                        </div>
                                                    </div>
                                                )}
                                                {/* Vertical bus line (Hidden for Management) */}
                                                {div.id !== 1 && <div className={styles.divBusV} style={{background: accent}} />}

                                                {/* Department Groups */}
                                                <div className={styles.deptColumns}>
                                                    {departments.map(({ dept, nodes }) => {
                                                        // 1. Extract Apex nodes (Division Managers) to lead the department
                                                        const apexNodes = nodes.filter(n => {
                                                            const t = n.pos.title.toLowerCase();
                                                            // Exclude branch-specific managers from the top Apex
                                                            if (t.includes('branch') || t.includes('สาขา')) return false;
                                                            return t.includes('mgr') || t.includes('manager') || t.includes('ผู้จัดการ') || t.includes('head') || t.includes('หัวหน้า');
                                                        });
                                                        const leafNodes = nodes.filter(n => !apexNodes.includes(n));

                                                        // 2. Group LEAF nodes by branch
                                                        const branchGroups = branches.map(branch => {
                                                            const branchNodes = leafNodes.filter(({ emp }) => emp?.branches?.name === branch.name);
                                                            if (branchNodes.length === 0) return null;
                                                            // Sort branch manager to the top of branch stack
                                                            const sortedNodes = [...branchNodes].sort((a, b) => {
                                                                const isMgmtA = a.pos.title.toLowerCase().includes('mgr') || a.pos.title.toLowerCase().includes('manager') || a.pos.title.toLowerCase().includes('ผู้จัดการ');
                                                                const isMgmtB = b.pos.title.toLowerCase().includes('mgr') || b.pos.title.toLowerCase().includes('manager') || b.pos.title.toLowerCase().includes('ผู้จัดการ');
                                                                if (isMgmtA && !isMgmtB) return -1;
                                                                if (!isMgmtA && isMgmtB) return 1;
                                                                return 0;
                                                            });
                                                            return { branch, nodes: sortedNodes };
                                                        }).filter(Boolean) as { branch: { id: string; name: string }; nodes: { pos: JobPosition; emp: any | null }[] }[];

                                                        // 3. Leaf nodes without a branch (Central)
                                                        const noBranchLeafNodes = leafNodes.filter(({ emp }) => !emp || !emp.branches?.name);

                                                        return (
                                                            <div key={dept.id} className={styles.deptColumn}>
                                                                {/* Department Tag (Hidden for Management) */}
                                                                {div.id !== 1 && (
                                                                    <div className={styles.deptTag} style={{color: accent, borderColor: accent}}>
                                                                        {dept.name}
                                                                    </div>
                                                                )}

                                                                {/* APEX NODES: Always at the top center */}
                                                                {apexNodes.length > 0 && (
                                                                    <div className={styles.apexStack}>
                                                                        {apexNodes.map(({ pos, emp }, i) => (
                                                                            <div key={`apex-${pos.id}-${i}`} className={styles.apexItem}>
                                                                                {!emp ? (
                                                                                    <div className={`${styles.staffCard} ${styles.vacantCard}`}>
                                                                                        <div className={styles.vacantIcon}></div>
                                                                                        <div className={styles.staffInfo}>
                                                                                            <div className={styles.staffPosition}>{pos.title}</div>
                                                                                            <div className={styles.staffName}>&nbsp;</div>
                                                                                        </div>
                                                                                    </div>
                                                                                ) : (
                                                                                    <div 
                                                                                        className={styles.staffCard}
                                                                                        data-node-id={`emp-${emp.emp_id}`}
                                                                                        style={{
                                                                                            '--accent': accent,
                                                                                            borderColor: accent,
                                                                                            borderWidth: '2px'
                                                                                        } as any}
                                                                                    >
                                                                                        <div className={styles.staffIcon} style={{background: accent, color: 'white'}}>
                                                                                            {emp.name?.charAt(0)}
                                                                                        </div>
                                                                                        <div className={styles.staffInfo}>
                                                                                            <div className={styles.staffPosition}>{pos.title}</div>
                                                                                            <div className={styles.staffName}>
                                                                                                {emp.name}
                                                                                                {emp.salary_type === 'daily' && <span className={styles.internBadge}>ฝึกงาน</span>}
                                                                                                {emp.is_on_trial && <span className={styles.trialBadge}>ทดลองงาน</span>}
                                                                                            </div>
                                                                                        </div>
                                                                                    </div>
                                                                                )}
                                                                            </div>
                                                                        ))}
                                                                        <div className={styles.apexLinkV} style={{background: accent}} />
                                                                    </div>
                                                                )}
                                                                
                                                                {/* Branch roots spread horizontally */}
                                                                <div className={styles.branchRoots}>
                                                                    {branchGroups.map(({ branch, nodes: brNodes }) => (
                                                                        <div key={branch.id} className={styles.branchRoot}>
                                                                            <div className={styles.branchBadge}>{branch.name}</div>
                                                                            <div className={styles.deptNodeStack}>
                                                                                {brNodes.map(({ pos, emp }, i) => {
                                                                                    if (!emp) {
                                                                                        return (
                                                                                            <div key={`vacant-${pos.id}-${i}`} className={`${styles.staffCard} ${styles.vacantCard}`}>
                                                                                                <div className={styles.vacantIcon}></div>
                                                                                                <div className={styles.staffInfo}>
                                                                                                    <div className={styles.staffPosition}>{pos.title}</div>
                                                                                                    <div className={styles.staffName}>&nbsp;</div>
                                                                                                </div>
                                                                                            </div>
                                                                                        );
                                                                                    }
                                                                                    const isMgmt = pos.title.toLowerCase().includes('mgr') || pos.title.toLowerCase().includes('manager') || pos.title.toLowerCase().includes('ผู้จัดการ') || pos.title.toLowerCase().includes('head') || pos.title.toLowerCase().includes('sup');
                                                                                    return (
                                                                                        <div 
                                                                                            key={emp.emp_id} 
                                                                                            className={styles.staffCard}
                                                                                            data-node-id={`emp-${emp.emp_id}`}
                                                                                            style={{
                                                                                                '--accent': accent,
                                                                                                borderColor: isMgmt ? accent : '#e2e8f0',
                                                                                                borderWidth: isMgmt ? '2px' : '1px'
                                                                                            } as any}
                                                                                        >
                                                                                            <div className={styles.staffIcon} style={{background: isMgmt ? accent : '#f1f5f9', color: isMgmt ? 'white' : accent}}>
                                                                                                {emp.name?.charAt(0)}
                                                                                            </div>
                                                                                            <div className={styles.staffInfo}>
                                                                                                <div className={styles.staffPosition}>{pos.title}</div>
                                                                                                <div className={styles.staffName}>
                                                                                                    {emp.name}
                                                                                                    {emp.salary_type === 'daily' && <span className={styles.internBadge}>ฝึกงาน</span>}
                                                                                                    {emp.is_on_trial && <span className={styles.trialBadge}>ทดลองงาน</span>}
                                                                                                </div>
                                                                                            </div>
                                                                                        </div>
                                                                                    );
                                                                                })}
                                                                            </div>
                                                                        </div>
                                                                    ))}
                                                                    
                                                                    {noBranchLeafNodes.length > 0 && (
                                                                        <div className={styles.branchRoot}>
                                                                            {noBranchLeafNodes.some(n => !!n.emp) && <div className={styles.branchBadge}>ส่วนกลาง</div>}
                                                                            <div className={styles.deptNodeStack}>
                                                                                {noBranchLeafNodes.map(({ pos, emp }, i) => {
                                                                                    if (!emp) {
                                                                                        return (
                                                                                            <div key={`vacant-nobr-${pos.id}-${i}`} className={`${styles.staffCard} ${styles.vacantCard}`}>
                                                                                                <div className={styles.vacantIcon}></div>
                                                                                                <div className={styles.staffInfo}>
                                                                                                    <div className={styles.staffPosition}>{pos.title}</div>
                                                                                                    <div className={styles.staffName}>&nbsp;</div>
                                                                                                </div>
                                                                                            </div>
                                                                                        );
                                                                                    }
                                                                                    const isMgmt = pos.title.toLowerCase().includes('mgr') || pos.title.toLowerCase().includes('manager') || pos.title.toLowerCase().includes('ผู้จัดการ') || pos.title.toLowerCase().includes('head') || pos.title.toLowerCase().includes('sup');
                                                                                    return (
                                                                                        <div 
                                                                                            key={emp.emp_id} 
                                                                                            className={styles.staffCard}
                                                                                            data-node-id={`emp-${emp.emp_id}`}
                                                                                            style={{
                                                                                                '--accent': accent,
                                                                                                borderColor: isMgmt ? accent : '#e2e8f0',
                                                                                                borderWidth: isMgmt ? '2px' : '1px'
                                                                                            } as any}
                                                                                        >
                                                                                            <div className={styles.staffIcon} style={{background: isMgmt ? accent : '#f1f5f9', color: isMgmt ? 'white' : accent}}>
                                                                                                {emp.name?.charAt(0)}
                                                                                            </div>
                                                                                            <div className={styles.staffInfo}>
                                                                                                <div className={styles.staffPosition}>{pos.title}</div>
                                                                                                <div className={styles.staffName}>
                                                                                                    {emp.name}
                                                                                                    {emp.salary_type === 'daily' && <span className={styles.internBadge}>ฝึกงาน</span>}
                                                                                                    {emp.is_on_trial && <span className={styles.trialBadge}>ทดลองงาน</span>}
                                                                                                </div>
                                                                                            </div>
                                                                                        </div>
                                                                                    );
                                                                                })}
                                                                            </div>
                                                                        </div>
                                                                    )}
                                                                </div>
                                                            </div>
                                                        );
                                                    })}
                                                </div>
                                            </div>
                                        );
                                    })}
                                </div>
                            </div>
                        </div>
                    </div>
                </div>
            )}

            {/* MODALS */}
            {deptModal.open && (
                <div className={styles.modalOverlay}>
                    <div className={styles.modal}>
                        <div className={styles.modalHeader}>
                            <h3>{deptModal.isEdit ? 'แก้ไขฝ่าย' : 'เพิ่มฝ่ายใหม่'}</h3>
                            <button onClick={() => setDeptModal({...deptModal, open: false})}><XMarkIcon style={{width: 20}}/></button>
                        </div>
                        <form onSubmit={saveDept}>
                            <div className={styles.formGroup}>
                                <label>ชื่อฝ่าย (Division Name)</label>
                                <input 
                                    className={styles.input} 
                                    required 
                                    value={deptModal.name} 
                                    onChange={e => setDeptModal({...deptModal, name: e.target.value})} 
                                />
                            </div>
                            <div className={styles.modalActions}>
                                <button type="button" className={styles.btnGhost} onClick={() => setDeptModal({...deptModal, open: false})}>ยกเลิก</button>
                                <button type="submit" className={styles.btnBlue}>บันทึกข้อมูล</button>
                            </div>
                        </form>
                    </div>
                </div>
            )}

            {secModal.open && (
                <div className={styles.modalOverlay}>
                    <div className={styles.modal}>
                        <div className={styles.modalHeader}>
                            <h3>{secModal.isEdit ? 'แก้ไขแผนก' : 'เพิ่มแผนกใหม่'}</h3>
                            <button onClick={() => setSecModal({...secModal, open: false})}><XMarkIcon style={{width: 20}}/></button>
                        </div>
                        <form onSubmit={saveSec}>
                            <div className={styles.formGroup}>
                                <label>ภายใต้ฝ่าย (Parent Division)</label>
                                <select 
                                    className={styles.input} 
                                    required 
                                    value={secModal.division_id} 
                                    onChange={e => setSecModal({...secModal, division_id: Number(e.target.value)})}
                                >
                                    <option value="">เลือกฝ่าย...</option>
                                    {deptLayers.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}
                                </select>
                            </div>
                            <div className={styles.formGroup}>
                                <label>ชื่อแผนก (Department Name)</label>
                                <input 
                                    className={styles.input} 
                                    required 
                                    value={secModal.name} 
                                    onChange={e => setSecModal({...secModal, name: e.target.value})} 
                                />
                            </div>
                            <div className={styles.modalActions}>
                                <button type="button" className={styles.btnGhost} onClick={() => setSecModal({...secModal, open: false})}>ยกเลิก</button>
                                <button type="submit" className={styles.btnBlue}>บันทึกข้อมูล</button>
                            </div>
                        </form>
                    </div>
                </div>
            )}

            {posModal.open && (
                <div className={styles.modalOverlay}>
                    <div className={styles.modal}>
                        <div className={styles.modalHeader}>
                            <h3>{posModal.isEdit ? 'แก้ไขตำแหน่ง' : 'เพิ่มตำแหน่งงานใหม่'}</h3>
                            <button onClick={() => setPosModal({...posModal, open: false})}><XMarkIcon style={{width: 20}}/></button>
                        </div>
                        <form onSubmit={savePos}>
                            <div className={styles.formGroup}>
                                <label>ชื่อตำแหน่ง (Job Title)</label>
                                <input 
                                    className={styles.input} 
                                    required 
                                    value={posModal.title} 
                                    onChange={e => setPosModal({...posModal, title: e.target.value})} 
                                />
                            </div>
                            <div className={styles.formGroup}>
                                <label>แผนก (Department)</label>
                                <select 
                                    className={styles.input} 
                                    required 
                                    value={posModal.department_id} 
                                    onChange={e => setPosModal({...posModal, department_id: Number(e.target.value)})}
                                >
                                    <option value="0">Executive (No Dept)</option>
                                    {secLayers.map(s => <option key={s.id} value={s.id}>{s.name} ({deptLayers.find(d => d.id === s.division_id)?.name})</option>)}
                                </select>
                            </div>
                            <div className={styles.formGroup}>
                                <label>ประเภทโหนด (Node Type)</label>
                                <select 
                                    className={styles.input} 
                                    value={posModal.node_type || "staff"} 
                                    onChange={e => setPosModal({...posModal, node_type: e.target.value})}
                                >
                                    <option value="staff">Staff (General)</option>
                                    <option value="executive">Executive (Leadership)</option>
                                </select>
                            </div>
                            <div className={styles.formGroup} style={{flexDirection: 'row', alignItems: 'center', gap: 10}}>
                                <input 
                                    type="checkbox" 
                                    checked={posModal.is_ot_eligible} 
                                    onChange={e => setPosModal({...posModal, is_ot_eligible: e.target.checked})} 
                                />
                                <label>มีสิทธิ์ได้รับ OT (OT Eligible)</label>
                            </div>
                            <div className={styles.modalActions}>
                                <button type="button" className={styles.btnGhost} onClick={() => setPosModal({...posModal, open: false})}>ยกเลิก</button>
                                <button type="submit" className={styles.btnBlue}>บันทึกข้อมูล</button>
                            </div>
                        </form>
                    </div>
                </div>
            )}
        </div>
    );
}

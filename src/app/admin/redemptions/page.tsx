"use client";

import { useState, useEffect } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import styles from "./redemptions.module.css";
import Link from "next/link";
import AlertModal, { AlertState } from "@/components/AlertModal";

interface Employee {
  name: string;
  emp_id: string;
}

interface CoinCost {
  coin_type: string;
  amount: number;
}

interface Reward {
  name: string;
  required_coins: number;
  required_coin_type: string;
  costs?: CoinCost[] | null;
}

interface Processor {
  name: string;
}

type GoldSourceCategory = "SALES" | "ACTIVITY" | "EXCHANGE" | "MANUAL";

interface GoldRedemptionSourceItem {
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

interface GoldRedemptionAttribution {
  gold_spent: number;
  is_refunded: boolean;
  sales_coins: number;
  activity_coins: number;
  exchange_coins: number;
  manual_coins: number;
  unmatched_coins: number;
  sources: GoldRedemptionSourceItem[];
}

interface GoldLotAllocationRecord {
  redemption_id: number;
  reward_name: string;
  redeemed_at: string;
  status: string;
  used_coins: number;
}

interface GoldEarningLotDetail {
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

interface EmployeeGoldHistoryResult {
  emp_id: string;
  employee_name: string;
  current_balance: number;
  total_original_earned: number;
  total_reclaimed: number;
  total_net_earned: number;
  total_redeemed_active: number;
  lots: GoldEarningLotDetail[];
}

interface Redemption {
  id: number;
  emp_id: string;
  reward_id: number;
  quantity: number;
  points_spent: number;
  coin_type_id: string | null;
  costs?: CoinCost[] | null;
  status: "pending" | "fulfilled" | "rejected" | "cancelled";
  redeemed_at: string;
  fulfilled_at: string | null;
  cancelled_reason: string | null;
  employee: Employee;
  reward: Reward;
  processor: Processor | null;
  gold_attribution?: GoldRedemptionAttribution | null;
}

function formatThaiDateShort(isoStr?: string | null): string {
  if (!isoStr) return "-";
  const d = new Date(isoStr);
  if (isNaN(d.getTime())) return "-";
  return d.toLocaleDateString("th-TH", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });
}

function formatThaiDateTime(isoStr?: string | null): string {
  if (!isoStr) return "-";
  const d = new Date(isoStr);
  if (isNaN(d.getTime())) return "-";
  return d.toLocaleString("th-TH", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function getCategoryChipClass(category: GoldSourceCategory): string {
  if (category === "SALES") return styles.catChip_SALES;
  if (category === "ACTIVITY") return styles.catChip_ACTIVITY;
  if (category === "EXCHANGE") return styles.catChip_EXCHANGE;
  return styles.catChip_MANUAL;
}

function getRedemptionCosts(r: Redemption): CoinCost[] {
  if (r.costs && Array.isArray(r.costs) && r.costs.length > 0) {
    return r.costs;
  }
  if (r.reward?.costs && Array.isArray(r.reward.costs) && r.reward.costs.length > 0) {
    return r.reward.costs.map((c) => ({
      coin_type: c.coin_type,
      amount: c.amount * (r.quantity || 1),
    }));
  }
  return [
    {
      coin_type: r.coin_type_id || r.reward?.required_coin_type || "COIN",
      amount: r.points_spent || r.reward?.required_coins || 0,
    },
  ];
}

export default function AdminRedemptionsPage() {
  const queryClient = useQueryClient();
  const [activeTab, setActiveTab] = useState<"pending" | "history">("pending");

  // Filter State
  const [searchQuery, setSearchQuery] = useState("");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [rewardFilter, setRewardFilter] = useState("");
  const [isExporting, setIsExporting] = useState(false);

  // Modal State
  const [fulfillModalOpen, setFulfillModalOpen] = useState(false);
  const [fulfillId, setFulfillId] = useState<number | null>(null);
  
  const [rejectModalOpen, setRejectModalOpen] = useState(false);
  const [rejectId, setRejectId] = useState<number | null>(null);
  const [rejectReason, setRejectReason] = useState("");
  const [processing, setProcessing] = useState(false);

  // Full Gold History Modal State
  const [goldHistoryOpen, setGoldHistoryOpen] = useState(false);
  const [goldHistoryLoading, setGoldHistoryLoading] = useState(false);
  const [goldHistoryData, setGoldHistoryData] = useState<EmployeeGoldHistoryResult | null>(null);
  const [goldHistoryEmpLabel, setGoldHistoryEmpLabel] = useState("");
  const [highlightRedemptionId, setHighlightRedemptionId] = useState<number | null>(null);

  const openGoldHistoryModal = async (empId: string, empName: string, redemptionId?: number) => {
    setGoldHistoryEmpLabel(`${empName} (${empId})`);
    setHighlightRedemptionId(redemptionId ?? null);
    setGoldHistoryData(null);
    setGoldHistoryOpen(true);
    setGoldHistoryLoading(true);
    try {
      const res = await fetch(`/api/admin/redemptions/gold-history?emp_id=${encodeURIComponent(empId)}`);
      const json = await res.json();
      if (json.success && json.history) {
        setGoldHistoryData(json.history);
      } else {
        showAlert(json.error || "ไม่สามารถโหลดประวัติเหรียญทองได้", "error");
      }
    } catch {
      showAlert("เกิดข้อผิดพลาดในการโหลดประวัติเหรียญทอง", "error");
    } finally {
      setGoldHistoryLoading(false);
    }
  };

  const renderGoldAttributionBlock = (
    r: Redemption,
    options?: { showAllSources?: boolean; maxWidth?: string | number }
  ) => {
    const ga = r.gold_attribution;
    if (!ga || ga.gold_spent <= 0) return null;

    const showAll = options?.showAllSources ?? false;
    const visibleSources = showAll ? ga.sources : ga.sources.slice(0, 3);
    const hiddenCount = ga.sources.length - visibleSources.length;

    return (
      <div
        className={styles.goldAttrBox}
        style={options?.maxWidth ? { maxWidth: options.maxWidth } : undefined}
      >
        <div className={styles.goldAttrHeader}>
          <span className={styles.goldAttrTitle}>ที่มาเหรียญทอง (FIFO):</span>
          {ga.is_refunded && (
            <span className={`${styles.catChip} ${styles.catChipRefunded}`}>
              คืนเหรียญแล้ว
            </span>
          )}
          {ga.sales_coins > 0 && (
            <span className={`${styles.catChip} ${styles.catChip_SALES}`}>
              การขาย {ga.sales_coins} เหรียญ
            </span>
          )}
          {ga.activity_coins > 0 && (
            <span className={`${styles.catChip} ${styles.catChip_ACTIVITY}`}>
              กิจกรรม/ผลงาน {ga.activity_coins} เหรียญ
            </span>
          )}
          {ga.exchange_coins > 0 && (
            <span className={`${styles.catChip} ${styles.catChip_EXCHANGE}`}>
              แลกจาก Silver {ga.exchange_coins} เหรียญ
            </span>
          )}
          {ga.manual_coins > 0 && (
            <span className={`${styles.catChip} ${styles.catChip_MANUAL}`}>
              มอบพิเศษ {ga.manual_coins} เหรียญ
            </span>
          )}
          {ga.unmatched_coins > 0 && (
            <span className={`${styles.catChip} ${styles.catChipRefunded}`}>
              ไม่พบที่มา {ga.unmatched_coins} เหรียญ
            </span>
          )}
        </div>

        {visibleSources.length > 0 && (
          <div className={styles.goldSourceList}>
            {visibleSources.map((src, sIdx) => (
              <div key={`${src.ledger_id}-${sIdx}`} className={styles.goldSourceItem}>
                <div className={styles.goldSourceTopRow}>
                  <span className={`${styles.catChip} ${getCategoryChipClass(src.category)}`}>
                    [{src.category_label}] ใช้ {src.used_coins} เหรียญ
                  </span>
                  <span className={styles.goldSourceDate}>
                    ได้รับ {formatThaiDateShort(src.earned_at)}
                  </span>
                </div>
                <div className={styles.goldSourceSummary}>{src.summary}</div>
              </div>
            ))}
            {hiddenCount > 0 && (
              <div style={{ fontSize: 11.5, color: "#92400e", fontWeight: 600, paddingLeft: 2 }}>
                + อีก {hiddenCount} รายการ (คลิกดูประวัติทั้งหมดด้านล่าง)
              </div>
            )}
          </div>
        )}

        <button
          type="button"
          className={styles.goldHistoryBtn}
          onClick={() => openGoldHistoryModal(r.emp_id, r.employee.name, r.id)}
        >
          <span>ดูประวัติที่มาเหรียญทองทั้งหมด ({r.employee.name})</span>
        </button>
      </div>
    );
  };
  const [alertState, setAlertState] = useState<AlertState>({ visible: false, message: "", type: "ok" });
  const showAlert = (message: string, type: "ok" | "error" = "ok") => setAlertState({ visible: true, message, type });
  const hideAlert = () => setAlertState(prev => ({ ...prev, visible: false }));

  const { data: redemptions = [], isLoading: loading } = useQuery<Redemption[]>({
    queryKey: ['admin-redemptions', activeTab],
    queryFn: async () => {
      const res = await fetch(`/api/admin/redemptions?status=${activeTab}`);
      const data = await res.json();
      return data.success ? data.redemptions : [];
    }
  });

  // Client-side filtering
  const filteredRedemptions = redemptions.filter((r) => {
    // 1. Search Query (Employee Name or ID)
    if (searchQuery) {
      const query = searchQuery.toLowerCase();
      if (!r.employee.name.toLowerCase().includes(query) && !r.emp_id.toLowerCase().includes(query)) {
        return false;
      }
    }
    // 2. Reward Filter
    if (rewardFilter && r.reward.name !== rewardFilter) {
      return false;
    }
    // 3. Date Range
    if (startDate || endDate) {
      const rDate = new Date(r.redeemed_at);
      rDate.setHours(0,0,0,0);
      if (startDate) {
        const start = new Date(startDate);
        start.setHours(0,0,0,0);
        if (rDate < start) return false;
      }
      if (endDate) {
        const end = new Date(endDate);
        end.setHours(0,0,0,0);
        if (rDate > end) return false;
      }
    }
    return true;
  });

  // Unique rewards for dropdown
  const uniqueRewards = Array.from(new Set(redemptions.map(r => r.reward.name)));

  const handleExport = async () => {
    if (filteredRedemptions.length === 0) {
      showAlert("ไม่มีข้อมูลสำหรับส่งออก", "error");
      return;
    }
    setIsExporting(true);
    try {
      const res = await fetch('/api/admin/redemptions/export-excel', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ 
          data: filteredRedemptions, 
          status: activeTab 
        })
      });
      if (!res.ok) throw new Error("Failed to export");
      const blob = await res.blob();
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `redemptions_${activeTab}_${new Date().toISOString().slice(0,10)}.xlsx`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.URL.revokeObjectURL(url);
    } catch (e) {
      console.error(e);
      showAlert("เกิดข้อผิดพลาดในการส่งออก Excel", "error");
    } finally {
      setIsExporting(false);
    }
  };

  const openFulfillModal = (id: number) => {
    setFulfillId(id);
    setFulfillModalOpen(true);
  };

  const handleFulfill = async () => {
    if (!fulfillId) return;
    setProcessing(true);
    try {
      const res = await fetch(`/api/admin/redemptions/${fulfillId}/fulfill`, {
        method: "PUT"
      });
      const data = await res.json();
      if (data.success) {
        showAlert("อนุมัติสำเร็จ", "ok");
        setFulfillModalOpen(false);
        queryClient.invalidateQueries({ queryKey: ['admin-redemptions'] });
      } else {
        showAlert(data.error || "ไม่สามารถอนุมัติได้", "error");
      }
    } catch (err) {
      showAlert("เกิดข้อผิดพลาดในการอนุมัติ", "error");
    } finally {
      setProcessing(false);
    }
  };

  const openRejectModal = (id: number) => {
    setRejectId(id);
    setRejectReason("");
    setRejectModalOpen(true);
  };

  const handleReject = async () => {
    if (!rejectId) return;
    if (!rejectReason.trim()) {
      showAlert("กรุณาระบุเหตุผลในการปฏิเสธ", "error");
      return;
    }

    setProcessing(true);
    try {
      const res = await fetch(`/api/admin/redemptions/${rejectId}/reject`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ cancelled_reason: rejectReason })
      });
      const data = await res.json();
      if (data.success) {
        showAlert("ปฏิเสธคำขอและคืนเหรียญเรียบร้อยแล้ว", "ok");
        setRejectModalOpen(false);
        queryClient.invalidateQueries({ queryKey: ['admin-redemptions'] });
      } else {
        showAlert(data.error || "ไม่สามารถปฏิเสธได้", "error");
      }
    } catch (err) {
      showAlert("เกิดข้อผิดพลาดในการปฏิเสธ", "error");
    } finally {
      setProcessing(false);
    }
  };

  return (
    <div className={styles.page}>
      <div className={styles.wrap}>
        <div className={styles.hero}>
          <div className={styles.heroLeft}>
            <h1 className={styles.heroH1}>อนุมัติการแลกของรางวัล</h1>
            <div className={styles.heroMeta}>
              <div className={styles.heroMetaDot} />
              จัดการคำขอแลกเหรียญรางวัลของพนักงาน
            </div>
          </div>
          <div>
            <Link href="/admin/rewards">
              <button style={{ padding: '8px 16px', borderRadius: '8px', border: '1px solid #d1d5db', background: 'white', cursor: 'pointer' }}>
                กลับไปจัดการของรางวัล
              </button>
            </Link>
          </div>
        </div>

        <div className={styles.tabs}>
          <button 
            className={`${styles.tab} ${activeTab === 'pending' ? styles.activeTab : ''}`}
            onClick={() => setActiveTab('pending')}
          >
            รออนุมัติ
          </button>
          <button 
            className={`${styles.tab} ${activeTab === 'history' ? styles.activeTab : ''}`}
            onClick={() => setActiveTab('history')}
          >
            ประวัติการอนุมัติ
          </button>
        </div>

        <div className={styles.filterBar}>
          <input 
            type="text" 
            placeholder="ค้นหาชื่อ หรือ รหัสพนักงาน..." 
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className={styles.filterInput}
          />
          <select 
            value={rewardFilter} 
            onChange={(e) => setRewardFilter(e.target.value)}
            className={styles.filterSelect}
          >
            <option value="">ของรางวัลทั้งหมด</option>
            {uniqueRewards.map(name => (
              <option key={name as string} value={name as string}>{name as string}</option>
            ))}
          </select>
          <input 
            type="date" 
            value={startDate}
            onChange={(e) => setStartDate(e.target.value)}
            className={styles.filterDate}
            title="ตั้งแต่วันที่"
          />
          <span style={{color: '#6b7280'}}>-</span>
          <input 
            type="date" 
            value={endDate}
            onChange={(e) => setEndDate(e.target.value)}
            className={styles.filterDate}
            title="ถึงวันที่"
          />
          <button 
            className={styles.exportBtn} 
            onClick={handleExport}
            disabled={isExporting || loading || redemptions.length === 0}
          >
            <svg width="20" height="20" fill="none" stroke="currentColor" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
            </svg>
            {isExporting ? "กำลังส่งออก..." : "ส่งออก Excel"}
          </button>
        </div>

        <div className={styles.tableCard}>
          {loading ? (
            <div className={styles.emptyState}>กำลังโหลด...</div>
          ) : redemptions.length === 0 ? (
            <div className={styles.emptyState}>ไม่พบข้อมูลการแลกของรางวัล</div>
          ) : filteredRedemptions.length === 0 ? (
            <div className={styles.emptyState}>ไม่พบข้อมูลที่ตรงกับเงื่อนไขการค้นหา</div>
          ) : (
            <div className={styles.tableWrapper}>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th>วันที่</th>
                    <th>พนักงาน</th>
                    <th>ของรางวัล</th>
                    <th>จำนวนเหรียญที่ใช้</th>
                    {activeTab === 'pending' ? (
                      <th>จัดการ</th>
                    ) : (
                      <th>สถานะ</th>
                    )}
                  </tr>
                </thead>
                <tbody>
                  {filteredRedemptions.map((r) => (
                    <tr key={r.id}>
                      <td>
                        <div className={styles.date}>
                          {new Date(r.redeemed_at).toLocaleDateString()}<br/>
                          {new Date(r.redeemed_at).toLocaleTimeString([], {hour: '2-digit', minute:'2-digit'})}
                        </div>
                      </td>
                      <td>
                        <div className={styles.employeeName}>{r.employee.name}</div>
                        <div style={{fontSize: '12px', color: '#6b7280'}}>รหัสพนักงาน: {r.emp_id}</div>
                      </td>
                      <td>
                        <div className={styles.rewardName}>{r.reward.name}</div>
                        <div style={{fontSize: '12px', color: '#6b7280'}}>จำนวน: {r.quantity}</div>
                      </td>
                      <td>
                        <div className={styles.costsContainer}>
                          {getRedemptionCosts(r).map((cost, idx) => (
                            <div key={idx} className={styles.costBadge}>
                              <img
                                src={`/images/coins/${cost.coin_type.toLowerCase()}.png`}
                                alt={cost.coin_type}
                                className={styles.costCoinIcon}
                                onError={(e) => {
                                  (e.currentTarget as HTMLElement).style.display = "none";
                                }}
                              />
                              <span className={styles.costAmount}>{cost.amount}</span>
                              <span className={styles.costType}>{cost.coin_type}</span>
                            </div>
                          ))}
                        </div>
                        {renderGoldAttributionBlock(r)}
                      </td>
                      {activeTab === 'pending' ? (
                        <td>
                          <div className={styles.actions}>
                            <button className={styles.fulfillBtn} onClick={() => openFulfillModal(r.id)} disabled={processing}>
                              อนุมัติ
                            </button>
                            <button className={styles.rejectBtn} onClick={() => openRejectModal(r.id)} disabled={processing}>
                              ปฏิเสธ
                            </button>
                          </div>
                        </td>
                      ) : (
                        <td>
                          {r.status === 'fulfilled' && <span className={`${styles.badge} ${styles.badgeFulfilled}`}>อนุมัติแล้ว</span>}
                          {r.status === 'rejected' && <span className={`${styles.badge} ${styles.badgeRejected}`}>ปฏิเสธแล้ว</span>}
                          {r.status === 'cancelled' && <span className={`${styles.badge} ${styles.badgeCancelled}`}>ยกเลิกแล้ว</span>}
                          
                          {r.processor && (
                            <div className={styles.processorName}>โดย: {r.processor.name}</div>
                          )}
                          
                          {(r.status === 'rejected' || r.status === 'cancelled') && r.cancelled_reason && (
                            <div className={styles.cancelReason}>เหตุผล: {r.cancelled_reason}</div>
                          )}
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {fulfillModalOpen && (
        <div className={styles.modalOverlay}>
          <div className={styles.modalContent} style={{ maxWidth: 560, maxHeight: "88vh", overflowY: "auto" }}>
            <h2 className={styles.modalTitle}>ยืนยันการอนุมัติ</h2>
            {(() => {
              const target = redemptions.find((item) => item.id === fulfillId);
              if (!target) return null;
              return (
                <div style={{ margin: "12px 0", padding: "12px", background: "#f8fafc", borderRadius: "8px", border: "1px solid #e2e8f0" }}>
                  <div style={{ fontWeight: 600, color: "#1e293b", marginBottom: 4 }}>
                    {target.reward.name} (จำนวน {target.quantity} ชิ้น)
                  </div>
                  <div style={{ fontSize: 13, color: "#64748b", marginBottom: 8 }}>
                    พนักงาน: {target.employee.name} ({target.emp_id})
                  </div>
                  <div style={{ fontSize: 12, color: "#64748b", marginBottom: 4 }}>เหรียญที่ใช้:</div>
                  <div className={styles.costsContainer}>
                    {getRedemptionCosts(target).map((cost, idx) => (
                      <div key={idx} className={styles.costBadge}>
                        <img
                          src={`/images/coins/${cost.coin_type.toLowerCase()}.png`}
                          alt={cost.coin_type}
                          className={styles.costCoinIcon}
                          onError={(e) => {
                            (e.currentTarget as HTMLElement).style.display = "none";
                          }}
                        />
                        <span className={styles.costAmount}>{cost.amount}</span>
                        <span className={styles.costType}>{cost.coin_type}</span>
                      </div>
                    ))}
                  </div>
                  {renderGoldAttributionBlock(target, { showAllSources: true, maxWidth: "100%" })}
                </div>
              );
            })()}
            <p className={styles.modalDesc}>
              คุณแน่ใจหรือไม่ที่จะอนุมัติคำขอนี้? หากอนุมัติแล้วระบบจะประมวลผลทันที
            </p>
            <div className={styles.modalActions}>
              <button 
                className={styles.cancelBtn} 
                onClick={() => setFulfillModalOpen(false)}
                disabled={processing}
              >
                ยกเลิก
              </button>
              <button 
                className={styles.confirmFulfillBtn} 
                onClick={handleFulfill}
                disabled={processing}
              >
                {processing ? "กำลังประมวลผล..." : "ยืนยันการอนุมัติ"}
              </button>
            </div>
          </div>
        </div>
      )}

      {rejectModalOpen && (
        <div className={styles.modalOverlay}>
          <div className={styles.modalContent}>
            <h2 className={styles.modalTitle}>ปฏิเสธการแลกของรางวัล</h2>
            {(() => {
              const target = redemptions.find((item) => item.id === rejectId);
              if (!target) return null;
              return (
                <div style={{ margin: "12px 0", padding: "12px", background: "#fef2f2", borderRadius: "8px", border: "1px solid #fecaca" }}>
                  <div style={{ fontWeight: 600, color: "#991b1b", marginBottom: 4 }}>
                    {target.reward.name} (จำนวน {target.quantity} ชิ้น)
                  </div>
                  <div style={{ fontSize: 13, color: "#7f1d1d", marginBottom: 8 }}>
                    พนักงาน: {target.employee.name} ({target.emp_id})
                  </div>
                  <div style={{ fontSize: 12, color: "#7f1d1d", marginBottom: 4 }}>เหรียญที่จะคืนให้พนักงาน:</div>
                  <div className={styles.costsContainer}>
                    {getRedemptionCosts(target).map((cost, idx) => (
                      <div key={idx} className={styles.costBadge}>
                        <img
                          src={`/images/coins/${cost.coin_type.toLowerCase()}.png`}
                          alt={cost.coin_type}
                          className={styles.costCoinIcon}
                          onError={(e) => {
                            (e.currentTarget as HTMLElement).style.display = "none";
                          }}
                        />
                        <span className={styles.costAmount}>{cost.amount}</span>
                        <span className={styles.costType}>{cost.coin_type}</span>
                      </div>
                    ))}
                  </div>
                </div>
              );
            })()}
            <p className={styles.modalDesc}>
              การดำเนินการนี้จะคืนสินค้ากลับเข้าสู่สต็อก และคืนเหรียญทั้งหมดตามรายการด้านบนเข้ากระเป๋าพนักงาน และไม่สามารถยกเลิกได้
            </p>
            
            <div className={styles.formGroup}>
              <label className={styles.label}>เหตุผลในการปฏิเสธ (จำเป็น)</label>
              <textarea 
                className={styles.input} 
                rows={3} 
                placeholder="เช่น สินค้าหมด"
                value={rejectReason}
                onChange={(e) => setRejectReason(e.target.value)}
              />
            </div>

            <div className={styles.modalActions}>
              <button 
                className={styles.cancelBtn} 
                onClick={() => setRejectModalOpen(false)}
                disabled={processing}
              >
                ยกเลิก
              </button>
              <button 
                className={styles.confirmRejectBtn} 
                onClick={handleReject}
                disabled={processing || !rejectReason.trim()}
              >
                {processing ? "กำลังประมวลผล..." : "ยืนยันการปฏิเสธ"}
              </button>
            </div>
          </div>
        </div>
      )}

      {goldHistoryOpen && (
        <div
          className={styles.modalOverlay}
          onClick={() => setGoldHistoryOpen(false)}
          style={{ zIndex: 1100 }}
        >
          <div
            className={styles.historyModalContent}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 12 }}>
              <div>
                <h2 className={styles.modalTitle} style={{ fontSize: 20, marginBottom: 4 }}>
                  ประวัติที่มาเหรียญทอง (Gold Coin) ทั้งหมด
                </h2>
                <div style={{ fontSize: 13.5, color: "#475569", fontWeight: 600 }}>
                  พนักงาน: {goldHistoryData ? `${goldHistoryData.employee_name} (${goldHistoryData.emp_id})` : goldHistoryEmpLabel}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setGoldHistoryOpen(false)}
                style={{
                  border: "1px solid #e2e8f0",
                  background: "#f8fafc",
                  borderRadius: 8,
                  padding: "6px 12px",
                  fontSize: 13,
                  fontWeight: 700,
                  color: "#475569",
                  cursor: "pointer",
                }}
              >
                ปิดหน้าต่าง
              </button>
            </div>

            {goldHistoryLoading ? (
              <div className={styles.emptyState}>กำลังดึงประวัติที่มาเหรียญทอง...</div>
            ) : !goldHistoryData ? (
              <div className={styles.emptyState}>ไม่พบข้อมูลประวัติเหรียญทอง</div>
            ) : (
              <>
                <div className={styles.historyStatsGrid}>
                  <div className={styles.historyStatCard}>
                    <div className={styles.historyStatLabel}>ได้รับสุทธิ (ไม่รวมที่ดึงคืน)</div>
                    <div className={styles.historyStatVal} style={{ color: "#059669" }}>
                      {goldHistoryData.total_net_earned} <span style={{ fontSize: 12, fontWeight: 600 }}>เหรียญ</span>
                    </div>
                  </div>
                  <div className={styles.historyStatCard}>
                    <div className={styles.historyStatLabel}>ใช้แลกของรางวัลแล้ว</div>
                    <div className={styles.historyStatVal} style={{ color: "#d97706" }}>
                      {goldHistoryData.total_redeemed_active} <span style={{ fontSize: 12, fontWeight: 600 }}>เหรียญ</span>
                    </div>
                  </div>
                  <div className={styles.historyStatCard}>
                    <div className={styles.historyStatLabel}>ถูกดึงคืน (ดีลยกเลิก/ก่อน มิ.ย.)</div>
                    <div className={styles.historyStatVal} style={{ color: "#dc2626" }}>
                      {goldHistoryData.total_reclaimed} <span style={{ fontSize: 12, fontWeight: 600 }}>เหรียญ</span>
                    </div>
                  </div>
                  <div className={styles.historyStatCard}>
                    <div className={styles.historyStatLabel}>คงเหลือในกระเป๋าปัจจุบัน</div>
                    <div className={styles.historyStatVal} style={{ color: "#1e40af" }}>
                      {goldHistoryData.current_balance} <span style={{ fontSize: 12, fontWeight: 600 }}>เหรียญ</span>
                    </div>
                  </div>
                </div>

                <div style={{ fontSize: 12, color: "#64748b", marginBottom: 8, fontWeight: 600 }}>
                  รายการเหรียญทองเรียงตามลำดับเวลาที่ได้รับก่อน → หลัง (FIFO) รวม {goldHistoryData.lots.length} รายการ:
                </div>

                {goldHistoryData.lots.length === 0 ? (
                  <div className={styles.emptyState}>ยังไม่มีประวัติการได้รับเหรียญทอง</div>
                ) : (
                  <div className={styles.historyLotsScroll}>
                    {goldHistoryData.lots.map((lot, idx) => {
                      const usedInHighlighted = highlightRedemptionId
                        ? lot.allocations.find((a) => a.redemption_id === highlightRedemptionId)
                        : null;
                      const isFullyReclaimed = lot.net_valid_coins === 0 && lot.reclaimed_coins > 0;

                      return (
                        <div
                          key={lot.ledger_id}
                          className={`${styles.historyLotCard} ${
                            usedInHighlighted ? styles.historyLotHighlight : ""
                          } ${isFullyReclaimed ? styles.historyLotReclaimed : ""}`}
                        >
                          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
                            <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                              <span style={{ fontSize: 12, fontWeight: 800, color: "#64748b" }}>
                                #{idx + 1}
                              </span>
                              <span className={`${styles.catChip} ${getCategoryChipClass(lot.category)}`}>
                                [{lot.category_label}] +{lot.original_coins} GOLD
                              </span>
                              {usedInHighlighted && (
                                <span
                                  style={{
                                    background: "#f59e0b",
                                    color: "#ffffff",
                                    fontSize: 11,
                                    fontWeight: 800,
                                    padding: "2px 8px",
                                    borderRadius: 999,
                                  }}
                                >
                                  ★ ใช้ในคำขอที่กำลังดู: {usedInHighlighted.used_coins} เหรียญ
                                </span>
                              )}
                            </div>
                            <span style={{ fontSize: 12, color: "#64748b", fontWeight: 600 }}>
                              ได้รับเมื่อ {formatThaiDateTime(lot.earned_at)}
                            </span>
                          </div>

                          <div style={{ fontSize: 13.5, fontWeight: 600, color: "#0f172a", lineHeight: 1.45 }}>
                            {lot.summary}
                          </div>

                          <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: 6, marginTop: 2 }}>
                            {lot.remaining_coins > 0 && (
                              <span
                                style={{
                                  fontSize: 11.5,
                                  fontWeight: 700,
                                  background: "#ecfdf5",
                                  color: "#047857",
                                  border: "1px solid #a7f3d0",
                                  padding: "2px 8px",
                                  borderRadius: 6,
                                }}
                              >
                                คงเหลือพร้อมใช้: {lot.remaining_coins} เหรียญ
                              </span>
                            )}
                            {lot.allocations.map((alloc, aIdx) => (
                              <span
                                key={`${alloc.redemption_id}-${aIdx}`}
                                style={{
                                  fontSize: 11.5,
                                  fontWeight: 700,
                                  background:
                                    alloc.redemption_id === highlightRedemptionId
                                      ? "#fef3c7"
                                      : "#f1f5f9",
                                  color:
                                    alloc.redemption_id === highlightRedemptionId
                                      ? "#92400e"
                                      : "#334155",
                                  border:
                                    alloc.redemption_id === highlightRedemptionId
                                      ? "1px solid #fbbf24"
                                      : "1px solid #cbd5e1",
                                  padding: "2px 8px",
                                  borderRadius: 6,
                                }}
                              >
                                ใช้แลก #{alloc.redemption_id} ({alloc.reward_name}): {alloc.used_coins} เหรียญ
                              </span>
                            ))}
                            {lot.reclaimed_coins > 0 && (
                              <span
                                style={{
                                  fontSize: 11.5,
                                  fontWeight: 700,
                                  background: "#fef2f2",
                                  color: "#b91c1c",
                                  border: "1px solid #fecaca",
                                  padding: "2px 8px",
                                  borderRadius: 6,
                                }}
                              >
                                ถูกดึงคืน: {lot.reclaimed_coins} เหรียญ
                                {lot.reclaim_reason ? ` (${lot.reclaim_reason})` : ""}
                              </span>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}

      <AlertModal alert={alertState} onClose={hideAlert} />
    </div>
  );
}

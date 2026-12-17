"use client";

import { useState, Suspense } from "react";
import styles from "./page.module.css";
import { User, Lock, Megaphone, X } from "lucide-react";
import { useSearchParams, useRouter } from "next/navigation";
import { useEffect } from "react";
import { collectClientBotSignals } from "@/utils/antiBotClient";

function LoginContent() {
    const router = useRouter();
    const searchParams = useSearchParams();
    const callbackUrl = searchParams.get("callbackUrl");

    useEffect(() => {
        // Pre-fetch the main app to speed up the transition
        router.prefetch("/directory");
    }, [router]);

    const [emp_id, setEmpId] = useState("");
    const [pin, setPin] = useState("");
    const [honeypot, setHoneypot] = useState("");
    const [msg, setMsg] = useState("");
    const [loading, setLoading] = useState(false);
    const [announcements, setAnnouncements] = useState<any[]>([]);
    const [showAnnouncements, setShowAnnouncements] = useState(false);

    useEffect(() => {
        fetch("/api/announcements")
            .then(res => res.json())
            .then(data => {
                if (data.ok && data.announcements.length > 0) {
                    setAnnouncements(data.announcements);
                    setShowAnnouncements(true);
                }
            })
            .catch(() => {});
    }, []);

    async function login() {
        if (!emp_id.trim() || !pin.trim()) return setMsg("กรุณากรอก ID และ PIN");
        setMsg("");
        setLoading(true);
        try {
            const r = await fetch("/api/auth/login", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    emp_id: emp_id.trim(),
                    pin: pin.trim(),
                    website_url: honeypot,
                    _botSignals: collectClientBotSignals(),
                }),
            });
            const data = await r.json().catch(() => ({}));
            if (!r.ok) {
                if (data?.error === "INVALID_CREDENTIALS") return setMsg("ID หรือ PIN ไม่ถูกต้อง");
                if (data?.error === "TOO_MANY_ATTEMPTS" || data?.error === "RATE_LIMITED") {
                    return setMsg(data?.message || "กรอกรหัสผิดเกินกำหนด กรุณารอสักครู่แล้วลองใหม่");
                }
                if (data?.error === "BOT_DETECTED" || data?.error === "BOT_ACCESS_DENIED") {
                    return setMsg("ระบบปฏิเสธการเข้าถึงอัตโนมัติ กรุณาเข้าใช้งานผ่านเบราว์เซอร์ปกติ");
                }
                return setMsg(data?.message || data?.error || "เข้าสู่ระบบไม่สำเร็จ");
            }
            
            // Redirect to callbackUrl if present (unless legacy /app), otherwise default to /directory
            const target = callbackUrl && callbackUrl !== "/app" ? callbackUrl : "/directory";
            router.push(target);
        } catch {
            setMsg("ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์ได้");
        } finally {
            setLoading(false);
        }
    }

    function handleKeyDown(e: React.KeyboardEvent) {
        if (e.key === "Enter") login();
    }

    return (
        <div className={styles.page}>

            {/* ── Hero band ── */}
            <div className={styles.hero}>
                <div className={styles.heroCircle2} />

                <div className={styles.logo}>
                    <span>T</span>
                </div>

                <h1 className={styles.heroTitle}>TERA GROUP</h1>
            </div>

            {/* ── Login card ── */}
            <div className={styles.card}>
                {/* Invisible Honeypot Field for Bot Trap */}
                <div
                    aria-hidden="true"
                    style={{
                        position: "absolute",
                        left: "-9999px",
                        width: "1px",
                        height: "1px",
                        overflow: "hidden",
                        opacity: 0,
                        pointerEvents: "none",
                    }}
                >
                    <label htmlFor="emp_website_url">Website</label>
                    <input
                        id="emp_website_url"
                        name="website_url"
                        type="text"
                        tabIndex={-1}
                        autoComplete="off"
                        value={honeypot}
                        onChange={(e) => setHoneypot(e.target.value)}
                    />
                </div>

                {/* EMP ID */}
                <label className={styles.label}>รหัสพนักงาน</label>
                <div className={styles.inputWrap}>
                    <span className={styles.inputIcon}><User size={18} strokeWidth={2.5} /></span>
                    <input
                        className={styles.input}
                        placeholder="เช่น TE00001"
                        value={emp_id}
                        onChange={(e) => setEmpId(e.target.value)}
                        onKeyDown={handleKeyDown}
                        autoCapitalize="characters"
                        autoComplete="username"
                        spellCheck={false}
                    />
                </div>

                {/* PIN */}
                <label className={styles.label}>PIN</label>
                <div className={styles.inputWrap}>
                    <span className={styles.inputIcon}><Lock size={18} strokeWidth={2.5} /></span>
                    <input
                        className={`${styles.input} ${styles.inputPin}`}
                        placeholder="••••••"
                        type="password"
                        inputMode="numeric"
                        maxLength={8}
                        value={pin}
                        onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))}
                        onKeyDown={handleKeyDown}
                        autoComplete="current-password"
                    />
                </div>

                {/* Submit */}
                <button
                    className={`${styles.btnLogin} ${loading ? styles.loading : ""}`}
                    onClick={login}
                    disabled={loading}
                >
                    {loading ? "" : "เข้าสู่ระบบ"}
                </button>

                {/* Error */}
                {msg && <div className={styles.error}>{msg}</div>}

                {/* Forgot PIN */}
                <div style={{ marginTop: "24px", textAlign: "center" }}>
                    <a href="/reset-pin" style={{ color: "var(--primary)", fontSize: "14px", textDecoration: "none", fontWeight: 500 }}>
                        ลืมรหัสผ่าน? (รีเซ็ต PIN)
                    </a>
                </div>
            </div>

            {/* ── Announcements Modal ── */}
            {showAnnouncements && announcements.length > 0 && (
                <div className={styles.modalOverlay} onClick={() => setShowAnnouncements(false)}>
                    <div className={styles.modal} onClick={e => e.stopPropagation()}>
                        <div className={styles.modalHeader} style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                            <h3 style={{ display: "flex", alignItems: "center", gap: "0.5rem", margin: 0, color: "var(--primary)", fontSize: "1.1rem" }}>
                                <Megaphone size={20} /> ประกาศข่าวสาร
                            </h3>
                            <button className={styles.closeBtn} onClick={() => setShowAnnouncements(false)}>
                                <X size={20} />
                            </button>
                        </div>
                        <div className={styles.modalBody} style={{ maxHeight: "60vh", overflowY: "auto" }}>
                            <div style={{ display: "flex", flexDirection: "column", gap: "1.25rem" }}>
                                {announcements.map(a => (
                                    <div key={a.id} style={{ paddingBottom: "1.25rem", borderBottom: "1px solid var(--border)" }}>
                                        <div style={{ fontWeight: 600, fontSize: "1rem", marginBottom: "0.4rem", color: "var(--text)" }}>{a.title}</div>
                                        {a.content && <div style={{ fontSize: "0.9rem", color: "var(--text2)", lineHeight: 1.6, whiteSpace: "pre-wrap" }}>{a.content}</div>}
                                        <div style={{ fontSize: "0.75rem", color: "var(--text4)", marginTop: "0.5rem" }}>{new Date(a.created_at).toLocaleDateString("th-TH")}</div>
                                    </div>
                                ))}
                            </div>
                        </div>
                    </div>
                </div>
            )}

            {/* ── Footer ── */}
            <p className={styles.footer}>© {new Date().getFullYear()} TERA GROUP</p>

        </div>
    );
}

export default function LoginPage() {
    return (
        <Suspense fallback={<div>Loading...</div>}>
            <LoginContent />
        </Suspense>
    );
}

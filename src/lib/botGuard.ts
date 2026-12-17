import crypto from "crypto";

/**
 * Known automated HTTP clients, CLI tools, headless browser drivers,
 * vulnerability scanners, and scraper bots.
 * Carefully excludes legitimate mobile/in-app browsers (LINE, LIFF, Safari, Chrome, Edge, Firefox).
 */
const AUTOMATED_BOT_UA_PATTERNS: RegExp[] = [
    /\b(curl|wget|httpie|libwww-perl|lwp-trivial)\b/i,
    /\b(python-requests|python-urllib|python-httpx|aiohttp|urllib3|scrapy|mechanize)\b/i,
    /\b(go-http-client|java\/|okhttp|apache-httpclient|jersey|restsharp)\b/i,
    /\b(axios\/|node-fetch|undici|got\/|superagent|needle\/)\b/i,
    /\b(postmanruntime|insomnia|paw\/|thunder client|restclient)\b/i,
    /\b(headlesschrome|phantomjs|slimerjs|casperjs|nightmare)\b/i,
    /\b(selenium|webdriver|playwright|puppeteer|cypress|chromedriver)\b/i,
    /\b(gptbot|chatgpt-user|oai-searchbot|claudebot|anthropic-ai|ccbot|bytespider|petalbot)\b/i,
    /\b(ahrefsbot|semrushbot|mj12bot|dotbot|blexbot|DataForSeoBot|censysinspect|zgrab|masscan|sqlmap|nikto|nmap|nuclei|gobuster|dirbuster|wfuzz|ffuf)\b/i,
];

export function getClientIp(req: Request): string {
    const xff = req.headers.get("x-forwarded-for");
    if (xff) {
        const first = xff.split(",")[0]?.trim();
        if (first) return first;
    }
    const realIp = req.headers.get("x-real-ip")?.trim();
    if (realIp) return realIp;
    const cfIp = req.headers.get("cf-connecting-ip")?.trim();
    if (cfIp) return cfIp;
    return "unknown";
}

export function isAutomatedBotUserAgent(
    userAgent: string | null,
    requireNonEmpty = false
): { isBot: boolean; reason?: string } {
    const ua = (userAgent || "").trim();
    if (!ua) {
        return requireNonEmpty
            ? { isBot: true, reason: "EMPTY_USER_AGENT" }
            : { isBot: false };
    }
    if (ua.length < 12) {
        return { isBot: true, reason: "SUSPICIOUS_SHORT_UA" };
    }
    for (const pattern of AUTOMATED_BOT_UA_PATTERNS) {
        if (pattern.test(ua)) {
            return { isBot: true, reason: `MATCHED_UA:${pattern.source}` };
        }
    }
    return { isBot: false };
}

/* ══════════════════════════════════════════════
   Sliding-Window In-Memory Rate Limiter & Lockout
══════════════════════════════════════════════ */

interface RateBucket {
    timestamps: number[];
}

const rateBuckets = new Map<string, RateBucket>();
let lastCleanupAt = Date.now();

function cleanupExpiredBuckets(now: number, maxWindowMs = 15 * 60 * 1000) {
    if (now - lastCleanupAt < 60_000) return;
    lastCleanupAt = now;
    for (const [key, bucket] of rateBuckets.entries()) {
        const fresh = bucket.timestamps.filter((t) => now - t < maxWindowMs);
        if (fresh.length === 0) {
            rateBuckets.delete(key);
        } else {
            bucket.timestamps = fresh;
        }
    }
}

export function checkSlidingRateLimit(
    key: string,
    maxRequests: number,
    windowMs: number
): { allowed: boolean; remaining: number; retryAfterSec: number } {
    const now = Date.now();
    cleanupExpiredBuckets(now);

    const existing = rateBuckets.get(key);
    const validTimestamps = existing
        ? existing.timestamps.filter((t) => now - t < windowMs)
        : [];

    if (validTimestamps.length >= maxRequests) {
        const oldest = validTimestamps[0] || now;
        const retryAfterSec = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
        rateBuckets.set(key, { timestamps: validTimestamps });
        return { allowed: false, remaining: 0, retryAfterSec };
    }

    validTimestamps.push(now);
    rateBuckets.set(key, { timestamps: validTimestamps });
    return {
        allowed: true,
        remaining: Math.max(0, maxRequests - validTimestamps.length),
        retryAfterSec: 0,
    };
}

export function recordFailedAuthAttempt(
    key: string,
    maxFailures: number,
    windowMs: number
): { locked: boolean; retryAfterSec: number } {
    const res = checkSlidingRateLimit(`fail:${key}`, maxFailures, windowMs);
    return { locked: !res.allowed, retryAfterSec: res.retryAfterSec };
}

export function isAuthLocked(
    key: string,
    maxFailures: number,
    windowMs: number
): { locked: boolean; retryAfterSec: number } {
    const now = Date.now();
    const bucket = rateBuckets.get(`fail:${key}`);
    if (!bucket) return { locked: false, retryAfterSec: 0 };

    const valid = bucket.timestamps.filter((t) => now - t < windowMs);
    if (valid.length >= maxFailures) {
        const oldest = valid[0] || now;
        return {
            locked: true,
            retryAfterSec: Math.max(1, Math.ceil((oldest + windowMs - now) / 1000)),
        };
    }
    return { locked: false, retryAfterSec: 0 };
}

export function clearFailedAuthAttempts(key: string): void {
    rateBuckets.delete(`fail:${key}`);
}

/* ══════════════════════════════════════════════
   Cryptographic One-Time Check-in Challenge Nonce
   Prevents automated cron/Python/Postman replay scripts
   & headless webdriver check-in bots.
══════════════════════════════════════════════ */

const consumedCheckinNonces = new Map<string, number>();

function getBotSecret(): string {
    return (
        process.env.JWT_SECRET ||
        process.env.ADMIN_PEPPER ||
        "hr-checkin-antibot-fallback-secret"
    );
}

function cleanupConsumedNonces(now: number) {
    if (consumedCheckinNonces.size < 500) return;
    for (const [jti, expAt] of consumedCheckinNonces.entries()) {
        if (expAt <= now) consumedCheckinNonces.delete(jti);
    }
}

export interface CheckinChallengePayload {
    emp_id: string;
    jti: string;
    iat: number;
    exp: number;
    uaHash: string;
}

function hashUa(ua: string | null): string {
    return crypto
        .createHash("sha256")
        .update((ua || "").trim())
        .digest("hex")
        .slice(0, 16);
}

export function issueCheckinChallenge(
    empId: string,
    userAgent: string | null
): { nonce: string; expiresAt: number } {
    const now = Date.now();
    const payload: CheckinChallengePayload = {
        emp_id: empId,
        jti: crypto.randomBytes(16).toString("hex"),
        iat: now,
        exp: now + 2 * 60 * 1000, // valid for 2 minutes
        uaHash: hashUa(userAgent),
    };
    const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
    const sig = crypto
        .createHmac("sha256", getBotSecret())
        .update(encoded)
        .digest("base64url");

    return {
        nonce: `${encoded}.${sig}`,
        expiresAt: payload.exp,
    };
}

export interface ClientBotProof {
    nonce?: string;
    webdriver?: boolean;
    automationFlags?: string[];
    trustedGesture?: boolean;
    screenW?: number;
    screenH?: number;
    tz?: string;
    clientTs?: number;
}

export function verifyAndConsumeCheckinBotProof(params: {
    empId: string;
    userAgent: string | null;
    proof: ClientBotProof | null | undefined;
}): { ok: boolean; reason?: string } {
    const { empId, userAgent, proof } = params;

    // 1. Check User-Agent for CLI / Script / Headless tools
    const uaCheck = isAutomatedBotUserAgent(userAgent, true);
    if (uaCheck.isBot) {
        return { ok: false, reason: uaCheck.reason || "BOT_USER_AGENT" };
    }

    if (!proof || typeof proof !== "object") {
        return { ok: false, reason: "MISSING_BOT_PROOF" };
    }

    // 2. Check client-reported headless / WebDriver / automation signals
    if (proof.webdriver === true) {
        return { ok: false, reason: "WEBDRIVER_DETECTED" };
    }
    if (Array.isArray(proof.automationFlags) && proof.automationFlags.length > 0) {
        return { ok: false, reason: `AUTOMATION_FLAGS:${proof.automationFlags.join(",")}` };
    }
    if (proof.trustedGesture === false) {
        return { ok: false, reason: "UNTRUSTED_SYNTHETIC_CLICK" };
    }
    if (
        typeof proof.screenW === "number" &&
        typeof proof.screenH === "number" &&
        (proof.screenW <= 0 || proof.screenH <= 0)
    ) {
        return { ok: false, reason: "HEADLESS_ZERO_SCREEN" };
    }

    // 3. Verify cryptographic signature & single-use nonce
    const rawNonce = String(proof.nonce || "").trim();
    const parts = rawNonce.split(".");
    if (parts.length !== 2) {
        return { ok: false, reason: "INVALID_NONCE_FORMAT" };
    }

    const [encoded, providedSig] = parts;
    const expectedSig = crypto
        .createHmac("sha256", getBotSecret())
        .update(encoded)
        .digest("base64url");

    const sigBufA = Buffer.from(providedSig);
    const sigBufB = Buffer.from(expectedSig);
    if (sigBufA.length !== sigBufB.length || !crypto.timingSafeEqual(sigBufA, sigBufB)) {
        return { ok: false, reason: "INVALID_NONCE_SIGNATURE" };
    }

    let payload: CheckinChallengePayload;
    try {
        payload = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8"));
    } catch {
        return { ok: false, reason: "CORRUPT_NONCE_PAYLOAD" };
    }

    const now = Date.now();
    cleanupConsumedNonces(now);

    if (!payload || payload.emp_id !== empId) {
        return { ok: false, reason: "NONCE_EMP_MISMATCH" };
    }
    if (!payload.exp || now > payload.exp) {
        return { ok: false, reason: "NONCE_EXPIRED" };
    }
    if (payload.uaHash !== hashUa(userAgent)) {
        return { ok: false, reason: "NONCE_UA_MISMATCH" };
    }
    if (consumedCheckinNonces.has(payload.jti)) {
        return { ok: false, reason: "NONCE_REPLAYED" };
    }

    // Burn nonce immediately so it can never be replayed
    consumedCheckinNonces.set(payload.jti, payload.exp);
    return { ok: true };
}

/**
 * Verifies that the uploaded check-in photo filename matches the authenticated employee
 * and was freshly uploaded via /api/upload within maxAgeMs (prevents static URL spoofing).
 */
export function verifyFreshEmployeePhotoUrl(
    photoUrl: string,
    empId: string,
    maxAgeMs = 10 * 60 * 1000
): { ok: boolean; reason?: string } {
    try {
        const cleanUrl = photoUrl.split("?")[0] || "";
        const lastSegment = decodeURIComponent(cleanUrl.split("/").pop() || "");
        const safeEmpPrefix = empId.replace(/[^a-zA-Z0-9._-]/g, "_") + "-";

        if (!lastSegment.startsWith(safeEmpPrefix)) {
            return { ok: false, reason: "PHOTO_OWNER_MISMATCH" };
        }

        // Filename format from /api/upload: <emp_id>-[prefix-]YYYYMMDD-HHMMSS-<epochMs>.<ext>
        const tsMatch = lastSegment.match(/-(\d{13})\.[a-zA-Z0-9]+$/);
        if (tsMatch) {
            const uploadedAtMs = Number(tsMatch[1]);
            const ageMs = Date.now() - uploadedAtMs;
            if (Number.isFinite(uploadedAtMs) && (ageMs > maxAgeMs || ageMs < -60_000)) {
                return { ok: false, reason: "STALE_PHOTO_TIMESTAMP" };
            }
        }
        return { ok: true };
    } catch {
        return { ok: false, reason: "INVALID_PHOTO_URL" };
    }
}

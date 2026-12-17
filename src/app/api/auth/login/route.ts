import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import bcrypt from "bcryptjs";
import { signToken } from "@/lib/jwt";
import {
    clearFailedAuthAttempts,
    getClientIp,
    isAuthLocked,
    isAutomatedBotUserAgent,
    recordFailedAuthAttempt,
} from "@/lib/botGuard";

const AUTH_WINDOW_MS = 10 * 60 * 1000; // 10 minutes
const MAX_FAILS_PER_ACCOUNT = 7;
const MAX_FAILS_PER_IP = 20;

export async function POST(req: Request) {
    const uaCheck = isAutomatedBotUserAgent(req.headers.get("user-agent"), true);
    if (uaCheck.isBot) {
        return NextResponse.json({ error: "BOT_DETECTED" }, { status: 403 });
    }

    const body = await req.json().catch(() => null);

    // Honeypot & client WebDriver/automation signals
    if (body?.website_url && String(body.website_url).trim().length > 0) {
        return NextResponse.json({ error: "BOT_DETECTED" }, { status: 403 });
    }
    const botSignals = body?._botSignals;
    if (
        botSignals &&
        (botSignals.webdriver === true ||
            (Array.isArray(botSignals.automationFlags) &&
                botSignals.automationFlags.length > 0))
    ) {
        return NextResponse.json({ error: "BOT_DETECTED" }, { status: 403 });
    }

    const emp_id = String(body?.emp_id || "").trim();
    const pin = String(body?.pin || "").trim();

    if (!emp_id || !pin) {
        return NextResponse.json({ error: "MISSING_FIELDS" }, { status: 400 });
    }

    const ip = getClientIp(req);
    const accountKey = `emp-login:${emp_id.toUpperCase()}:${ip}`;
    const ipKey = `emp-login-ip:${ip}`;

    const accLock = isAuthLocked(accountKey, MAX_FAILS_PER_ACCOUNT, AUTH_WINDOW_MS);
    const ipLock = isAuthLocked(ipKey, MAX_FAILS_PER_IP, AUTH_WINDOW_MS);
    if (accLock.locked || ipLock.locked) {
        const waitSec = Math.max(accLock.retryAfterSec, ipLock.retryAfterSec);
        return NextResponse.json(
            {
                error: "TOO_MANY_ATTEMPTS",
                message: `กรอกรหัสผิดเกินกำหนด กรุณารอ ${Math.ceil(waitSec / 60)} นาทีแล้วลองใหม่`,
            },
            {
                status: 429,
                headers: { "Retry-After": String(waitSec) },
            }
        );
    }

    const emp = await prisma.employees.findUnique({ where: { emp_id } });
    if (!emp || !emp.is_active || !emp.pin_hash) {
        recordFailedAuthAttempt(accountKey, MAX_FAILS_PER_ACCOUNT, AUTH_WINDOW_MS);
        recordFailedAuthAttempt(ipKey, MAX_FAILS_PER_IP, AUTH_WINDOW_MS);
        return NextResponse.json({ error: "INVALID_CREDENTIALS" }, { status: 401 });
    }

    const ok = await bcrypt.compare(pin, emp.pin_hash);
    if (!ok) {
        recordFailedAuthAttempt(accountKey, MAX_FAILS_PER_ACCOUNT, AUTH_WINDOW_MS);
        recordFailedAuthAttempt(ipKey, MAX_FAILS_PER_IP, AUTH_WINDOW_MS);
        return NextResponse.json({ error: "INVALID_CREDENTIALS" }, { status: 401 });
    }

    clearFailedAuthAttempts(accountKey);

    const token = signToken({ emp_id: emp.emp_id, role: "employee" });

    const res = NextResponse.json({ ok: true, emp_id: emp.emp_id, name: emp.name });
    res.cookies.set("token", token, {
        httpOnly: true,
        sameSite: "lax",
        secure: process.env.NODE_ENV === "production",
        path: "/",
        maxAge: 60 * 60 * 24 * 30, // 30 days
    });

    return res;
}

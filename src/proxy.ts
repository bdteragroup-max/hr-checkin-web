import { NextRequest, NextResponse } from "next/server";
import {
    checkSlidingRateLimit,
    getClientIp,
    isAutomatedBotUserAgent,
} from "@/lib/botGuard";

/**
 * Paths legitimately invoked server-to-server (LINE Webhook, HumanSoft Webhook, Cron jobs, Health check)
 * which do not carry browser User-Agents or browser Origin headers.
 */
function isServerToServerPath(pathname: string): boolean {
    return (
        pathname.startsWith("/api/webhook/") ||
        pathname.startsWith("/api/webhooks/") ||
        pathname.startsWith("/api/cron/") ||
        pathname === "/api/health"
    );
}

/**
 * Diagnostic / temporary maintenance routes that bots/scanners might probe:
 * require admin_token cookie to be present.
 */
function isInternalDiagOrFixPath(pathname: string): boolean {
    return (
        pathname.startsWith("/api/temp-") ||
        pathname.startsWith("/api/fix-") ||
        pathname.startsWith("/api/batch-fix-") ||
        pathname.startsWith("/api/diag-") ||
        pathname.startsWith("/api/dev/") ||
        pathname === "/api/dev"
    );
}

function applySecurityHeaders(res: NextResponse): NextResponse {
    res.headers.set("X-Robots-Tag", "noindex, nofollow, noarchive, nosnippet");
    res.headers.set("X-Content-Type-Options", "nosniff");
    res.headers.set("X-Frame-Options", "DENY");
    res.headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
    return res;
}

export function proxy(req: NextRequest) {
    const { pathname } = req.nextUrl;

    // 1. Allow legitimate server-to-server webhooks & cron jobs through without browser checks
    if (isServerToServerPath(pathname)) {
        return applySecurityHeaders(NextResponse.next());
    }

    const ua = req.headers.get("user-agent");
    const isApi = pathname.startsWith("/api/");
    const ip = getClientIp(req);

    // 2. Block automated CLI scripts, scrapers, AI crawlers, and headless browser User-Agents
    const botCheck = isAutomatedBotUserAgent(ua, isApi);
    if (botCheck.isBot) {
        const res = isApi
            ? NextResponse.json(
                  {
                      error: "BOT_ACCESS_DENIED",
                      message: "ไม่อนุญาตให้เข้าถึงระบบด้วยบอทหรือสคริปต์อัตโนมัติ",
                  },
                  { status: 403 }
              )
            : new NextResponse("Forbidden: Automated access is not permitted.", {
                  status: 403,
              });
        return applySecurityHeaders(res);
    }

    // 3. Guard internal diagnostic / fix endpoints from external probing
    if (isInternalDiagOrFixPath(pathname)) {
        const hasAdminCookie = Boolean(req.cookies.get("admin_token")?.value);
        if (!hasAdminCookie) {
            return applySecurityHeaders(
                NextResponse.json({ error: "FORBIDDEN" }, { status: 403 })
            );
        }
    }

    // 3.5 Redirect unauthenticated / expired-cookie navigations on /admin/* straight to /admin/login
    const isAdminPage = pathname === "/admin" || pathname.startsWith("/admin/");
    const isAdminPublicEndpoint =
        pathname === "/admin/login" || pathname === "/admin/logout";
    if (isAdminPage && !isAdminPublicEndpoint && req.method.toUpperCase() === "GET") {
        const hasAdminCookie = Boolean(req.cookies.get("admin_token")?.value);
        const hasEmployeeCookie = Boolean(req.cookies.get("token")?.value);
        const isSupervisorRecordsPath =
            pathname === "/admin/records" || pathname.startsWith("/admin/records/");

        const missingRequiredCookie = isSupervisorRecordsPath
            ? !hasAdminCookie && !hasEmployeeCookie
            : !hasAdminCookie;

        if (missingRequiredCookie) {
            const loginUrl = req.nextUrl.clone();
            const targetPath = `${pathname}${req.nextUrl.search || ""}`;
            loginUrl.pathname = "/admin/login";
            loginUrl.search =
                targetPath && targetPath !== "/admin"
                    ? `?next=${encodeURIComponent(targetPath)}`
                    : "";
            return applySecurityHeaders(NextResponse.redirect(loginUrl));
        }
    }

    // 4. Cross-site POST/PUT/PATCH/DELETE protection & per-IP Rate Limiting on APIs
    if (isApi) {
        const method = req.method.toUpperCase();
        const isMutating = ["POST", "PUT", "PATCH", "DELETE"].includes(method);

        if (isMutating) {
            // Verify Sec-Fetch-Site when sent by modern browsers
            const secFetchSite = req.headers.get("sec-fetch-site");
            if (secFetchSite === "cross-site") {
                return applySecurityHeaders(
                    NextResponse.json(
                        { error: "CROSS_SITE_BLOCKED", message: "ไม่อนุญาตการส่งคำขอข้ามโดเมน" },
                        { status: 403 }
                    )
                );
            }

            // Verify Origin matches Host when Origin header is present
            const origin = req.headers.get("origin");
            const host =
                req.headers.get("x-forwarded-host") || req.headers.get("host");
            if (origin && host) {
                try {
                    const originHost = new URL(origin).host;
                    const primaryHost = host.split(",")[0].trim();
                    if (originHost && primaryHost && originHost !== primaryHost) {
                        return applySecurityHeaders(
                            NextResponse.json(
                                { error: "ORIGIN_MISMATCH", message: "Origin ไม่ถูกต้อง" },
                                { status: 403 }
                            )
                        );
                    }
                } catch {
                    return applySecurityHeaders(
                        NextResponse.json({ error: "INVALID_ORIGIN" }, { status: 403 })
                    );
                }
            }
        }

        // Per-endpoint sliding-window rate limits
        const isAuthEndpoint =
            pathname === "/api/auth/login" ||
            pathname === "/api/admin/login" ||
            pathname === "/api/auth/reset-pin";
        const isCheckinMutation = pathname === "/api/checkins" && method === "POST";

        const rateCfg = isAuthEndpoint
            ? { bucket: `auth:${ip}`, limit: 15, windowMs: 60_000 }
            : isCheckinMutation
              ? { bucket: `checkin:${ip}`, limit: 10, windowMs: 60_000 }
              : { bucket: `api:${ip}`, limit: 240, windowMs: 60_000 };

        const rl = checkSlidingRateLimit(rateCfg.bucket, rateCfg.limit, rateCfg.windowMs);
        if (!rl.allowed) {
            const tooManyRes = NextResponse.json(
                {
                    error: "RATE_LIMITED",
                    message: `มีการส่งคำขอถี่เกินไป กรุณารอ ${rl.retryAfterSec} วินาทีแล้วลองใหม่`,
                },
                { status: 429 }
            );
            tooManyRes.headers.set("Retry-After", String(rl.retryAfterSec));
            return applySecurityHeaders(tooManyRes);
        }
    }

    return applySecurityHeaders(NextResponse.next());
}

export const config = {
    matcher: [
        /*
         * Match all request paths except static files, Next.js internals, fonts, and public templates/images
         */
        "/((?!_next/static|_next/image|favicon\\.ico|fonts/|templates/|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|css|js|woff|woff2|ttf)$).*)",
    ],
};

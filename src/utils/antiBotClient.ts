"use client";

let hasTrustedHumanGesture = false;
let listenersAttached = false;

function attachTrustedGestureListeners() {
    if (listenersAttached || typeof window === "undefined") return;
    listenersAttached = true;

    const markIfTrusted = (ev: Event) => {
        if (ev.isTrusted) {
            hasTrustedHumanGesture = true;
        }
    };

    window.addEventListener("pointerdown", markIfTrusted, { passive: true, capture: true });
    window.addEventListener("touchstart", markIfTrusted, { passive: true, capture: true });
    window.addEventListener("mousedown", markIfTrusted, { passive: true, capture: true });
    window.addEventListener("keydown", markIfTrusted, { passive: true, capture: true });
}

if (typeof window !== "undefined") {
    attachTrustedGestureListeners();
}

export function detectBrowserAutomationFlags(): {
    webdriver: boolean;
    automationFlags: string[];
} {
    if (typeof window === "undefined" || typeof navigator === "undefined") {
        return { webdriver: false, automationFlags: [] };
    }

    const flags: string[] = [];
    const nav = navigator as Navigator & { webdriver?: boolean };
    const win = window as unknown as Record<string, unknown>;
    const doc = document as unknown as Record<string, unknown>;

    const webdriver = Boolean(nav.webdriver);
    if (webdriver) flags.push("navigator.webdriver");

    const knownWindowGlobals = [
        "_phantom",
        "callPhantom",
        "__nightmare",
        "domAutomation",
        "domAutomationController",
        "__playwright",
        "__pwInitScripts",
        "_selenium",
        "__webdriver_evaluate",
        "__selenium_evaluate",
        "__webdriver_script_function",
        "__webdriver_script_fn",
        "__fxdriver_evaluate",
    ];

    for (const key of knownWindowGlobals) {
        if (key in win && win[key] !== undefined) {
            flags.push(`win.${key}`);
        }
    }

    // Detect ChromeDriver injected $cdc_ / cdc_ properties on document or window
    try {
        for (const k of Object.keys(doc)) {
            if (k.startsWith("$cdc_") || k.startsWith("cdc_")) {
                flags.push("chromedriver_cdc");
                break;
            }
        }
    } catch {
        // ignore
    }

    return { webdriver, automationFlags: flags };
}

export function collectClientBotSignals() {
    attachTrustedGestureListeners();
    const { webdriver, automationFlags } = detectBrowserAutomationFlags();

    return {
        webdriver,
        automationFlags,
        trustedGesture: hasTrustedHumanGesture,
        screenW: typeof window !== "undefined" ? window.screen?.width || 0 : 0,
        screenH: typeof window !== "undefined" ? window.screen?.height || 0 : 0,
        tz:
            typeof Intl !== "undefined"
                ? Intl.DateTimeFormat().resolvedOptions().timeZone || ""
                : "",
        clientTs: Date.now(),
    };
}

export async function acquireCheckinBotProof() {
    const signals = collectClientBotSignals();
    const res = await fetch("/api/checkins/challenge", {
        method: "GET",
        cache: "no-store",
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data?.nonce) {
        throw new Error(data?.error || "BOT_CHALLENGE_FAILED");
    }
    return {
        ...signals,
        nonce: String(data.nonce),
    };
}

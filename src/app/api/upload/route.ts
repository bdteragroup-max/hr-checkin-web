import { NextResponse } from "next/server";
import { verifyToken } from "@/lib/jwt";
import { cookies } from "next/headers";
import { supabase, supabaseAdmin } from "@/lib/supabase";

export const runtime = "nodejs";

function pad2(n: number) {
    return String(n).padStart(2, "0");
}

function safeFileName(name: string) {
    return name.replace(/[^a-zA-Z0-9._-]/g, "_");
}

async function resolveUploadUser(req: Request): Promise<{ emp_id: string; role: string } | null> {
    const cookieStore = await cookies();
    const token = cookieStore.get("token")?.value;
    if (token) {
        try {
            const payload = verifyToken(token);
            if (payload?.emp_id) {
                return { emp_id: payload.emp_id, role: payload.role || "employee" };
            }
        } catch {
            // Fall through to admin_token / Authorization header
        }
    }

    const adminToken = cookieStore.get("admin_token")?.value;
    if (adminToken) {
        try {
            const payload = verifyToken(adminToken);
            if (payload?.emp_id) {
                return { emp_id: payload.emp_id, role: payload.role || "admin" };
            }
        } catch {
            // Fall through to Authorization header
        }
    }

    const authHeader = req.headers.get("authorization");
    if (authHeader && authHeader.toLowerCase().startsWith("bearer ")) {
        const bearer = authHeader.slice(7).trim();
        if (bearer) {
            try {
                const payload = verifyToken(bearer);
                if (payload?.emp_id) {
                    return { emp_id: payload.emp_id, role: payload.role || "employee" };
                }
            } catch {
                return null;
            }
        }
    }

    return null;
}

/**
 * PUT: Generate a signed upload URL for direct client -> Supabase Storage upload.
 * This bypasses Vercel Serverless Function's 4.5MB request body limit (HTTP 413) for large PDFs or photos.
 */
export async function PUT(req: Request) {
    const authUser = await resolveUploadUser(req);
    if (!authUser) {
        return NextResponse.json({ ok: false, error: "SESSION_EXPIRED" }, { status: 401 });
    }
    const emp_id = authUser.emp_id;

    try {
        const body = await req.json().catch(() => ({}));
        const fileType = String(body.fileType || "").trim();
        const prefix = String(body.prefix || "").trim();

        const allowed = new Set([
            "image/jpeg",
            "image/png",
            "image/webp",
            "application/pdf",
            "application/vnd.ms-excel",
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        ]);
        if (!allowed.has(fileType)) {
            return NextResponse.json({ error: "INVALID_FILE_TYPE" }, { status: 400 });
        }

        const now = new Date();
        const dateFolder = `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`;
        const ext =
            fileType === "image/png" ? "png" :
            fileType === "image/webp" ? "webp" :
            fileType === "application/pdf" ? "pdf" :
            fileType === "application/vnd.ms-excel" ? "xls" :
            fileType === "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" ? "xlsx" :
            "jpg";

        const ms = now.getTime();
        const fileName = safeFileName(
            `${emp_id}-${prefix ? prefix + "-" : ""}${now.getFullYear()}${pad2(now.getMonth() + 1)}${pad2(now.getDate())}-${pad2(now.getHours())}${pad2(now.getMinutes())}${pad2(now.getSeconds())}-${ms}.${ext}`
        );
        const filePath = `${dateFolder}/${fileName}`;

        const { data, error } = await supabaseAdmin.storage
            .from("uploads")
            .createSignedUploadUrl(filePath);

        if (error || !data?.signedUrl) {
            return NextResponse.json({ ok: false, error: error?.message || "SIGNED_URL_FAILED" }, { status: 500 });
        }

        const { data: { publicUrl } } = supabaseAdmin.storage
            .from("uploads")
            .getPublicUrl(filePath);

        return NextResponse.json({
            ok: true,
            signedUrl: data.signedUrl,
            token: data.token,
            path: filePath,
            publicUrl
        });
    } catch (e: any) {
        return NextResponse.json({ ok: false, error: e.message || "ERROR" }, { status: 500 });
    }
}

export async function POST(req: Request) {
    // auth (supports employee token, admin_token, or Bearer token)
    const authUser = await resolveUploadUser(req);
    if (!authUser) {
        return NextResponse.json({ ok: false, error: "SESSION_EXPIRED" }, { status: 401 });
    }
    const emp_id = authUser.emp_id;

    // parse formData
    const form = await req.formData();
    const file = form.get("file");
    const prefix = String(form.get("prefix") || "").trim();

    if (!file || !(file instanceof File)) {
        return NextResponse.json({ error: "FILE_REQUIRED" }, { status: 400 });
    }

    const allowed = new Set([
        "image/jpeg", 
        "image/png", 
        "image/webp", 
        "application/pdf",
        "application/vnd.ms-excel",
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    ]);
    if (!allowed.has(file.type)) {
        return NextResponse.json({ error: "INVALID_FILE_TYPE" }, { status: 400 });
    }

    const maxBytes = 15 * 1024 * 1024; // 15MB
    if (file.size > maxBytes) {
        return NextResponse.json({ error: "FILE_TOO_LARGE" }, { status: 400 });
    }

    // date folder: YYYY-MM-DD
    const now = new Date();
    const dateFolder = `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`;

    const ext =
        file.type === "image/png" ? "png" :
        file.type === "image/webp" ? "webp" :
        file.type === "application/pdf" ? "pdf" :
        file.type === "application/vnd.ms-excel" ? "xls" :
        file.type === "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" ? "xlsx" :
        "jpg";

    const ms = now.getTime();
    const fileName = safeFileName(
        `${emp_id}-${prefix ? prefix + "-" : ""}${now.getFullYear()}${pad2(now.getMonth() + 1)}${pad2(now.getDate())}-${pad2(now.getHours())}${pad2(now.getMinutes())}${pad2(now.getSeconds())}-${ms}.${ext}`
    );

    const filePath = `${dateFolder}/${fileName}`;
    const arrayBuffer = await file.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);

    // Upload to Supabase Storage using Admin client to bypass RLS
    const { data, error } = await supabaseAdmin.storage
        .from("uploads")
        .upload(filePath, buffer, {
            contentType: file.type,
            upsert: true
        });

    if (error) {
        console.error("Supabase upload error:", error);
        return NextResponse.json({ error: "UPLOAD_FAILED", details: error.message }, { status: 500 });
    }

    // Get Public URL
    const { data: { publicUrl } } = supabaseAdmin.storage
        .from("uploads")
        .getPublicUrl(filePath);

    return NextResponse.json({ ok: true, url: publicUrl });
}

export async function DELETE(req: Request) {
    const authUser = await resolveUploadUser(req);
    if (!authUser) {
        return NextResponse.json({ ok: false, error: "SESSION_EXPIRED" }, { status: 401 });
    }
    const emp_id = authUser.emp_id;
    const isAdmin = authUser.role !== "employee";

    const body = await req.json().catch(() => ({}));
    const fileUrl = body.url;
    if (!fileUrl || typeof fileUrl !== "string") {
        return NextResponse.json({ error: "INVALID_URL" }, { status: 400 });
    }

    // Extract path from public URL
    // Format: https://.../storage/v1/object/public/uploads/YYYY-MM-DD/filename.ext
    const urlParts = fileUrl.split("/uploads/");
    if (urlParts.length < 2) return NextResponse.json({ ok: true });

    const filePath = urlParts[1];
    const fileName = filePath.split("/").pop() || "";

    if (!isAdmin && !fileName.startsWith(`${emp_id}-`)) {
        return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
    }

    try {
        await supabaseAdmin.storage.from("uploads").remove([filePath]);
        return NextResponse.json({ ok: true });
    } catch (e) {
        console.error("Supabase delete error:", e);
        return NextResponse.json({ ok: true });
    }
}

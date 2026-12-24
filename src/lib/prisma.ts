import { PrismaClient } from "@prisma/client";

const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient; prismaSchemaVersion?: number };

// Bust dev server in-memory singleton cache when client config or schema is updated
const CURRENT_SCHEMA_VERSION = 2026122401;

if (globalForPrisma.prismaSchemaVersion !== CURRENT_SCHEMA_VERSION) {
    if (globalForPrisma.prisma) {
        try {
            globalForPrisma.prisma.$disconnect();
        } catch {}
    }
    globalForPrisma.prisma = undefined;
    globalForPrisma.prismaSchemaVersion = CURRENT_SCHEMA_VERSION;
}

/**
 * In single-process local development, prefer DIRECT_URL (:5432 Session Pooler)
 * which avoids PgBouncer Transaction Mode's 4x round-trip overhead (BEGIN/DEALLOCATE ALL/COMMIT)
 * and prevents "bytes remaining on stream" drops on large result sets.
 * On Vercel Serverless, use DATABASE_URL (:6543 Transaction Pooler) with a safe connection_limit.
 */
function buildResilientDatabaseUrl(): string | undefined {
    const isLocalDev = !process.env.VERCEL && process.env.NODE_ENV !== "production";
    const raw = (isLocalDev && process.env.DIRECT_URL) ? process.env.DIRECT_URL : process.env.DATABASE_URL;
    if (!raw) return undefined;
    try {
        const parsed = new URL(raw);
        if (parsed.port === "6543") {
            parsed.searchParams.set("pgbouncer", "true");
            parsed.searchParams.set("connection_limit", "5");
        } else {
            parsed.searchParams.set("connection_limit", "5");
        }
        if (!parsed.searchParams.has("pool_timeout")) {
            parsed.searchParams.set("pool_timeout", "30");
        }
        if (!parsed.searchParams.has("connect_timeout")) {
            parsed.searchParams.set("connect_timeout", "15");
        }
        return parsed.toString();
    } catch {
        return raw;
    }
}

const TRANSIENT_PRISMA_CODES = new Set(["P1001", "P1002", "P1008", "P1017"]);

function isTransientDbError(err: any): boolean {
    if (!err) return false;
    if (err.code && TRANSIENT_PRISMA_CODES.has(String(err.code))) return true;
    const msg = String(err.message || "");
    return (
        msg.includes("Can't reach database server") ||
        msg.includes("Server has closed the connection") ||
        msg.includes("ConnectionReset") ||
        msg.includes("bytes remaining on stream") ||
        msg.includes("Connection terminated") ||
        msg.includes("Timed out fetching a new connection")
    );
}

function createPrismaClient(): PrismaClient {
    const dbUrl = buildResilientDatabaseUrl();
    const base = new PrismaClient({
        ...(dbUrl ? { datasources: { db: { url: dbUrl } } } : {}),
        log: ["warn", "error"],
    });

    const extended = base.$extends({
        query: {
            $allModels: {
                async $allOperations({ args, query }) {
                    const delays = [250, 600, 1200];
                    let lastErr: any;
                    for (let attempt = 0; attempt <= delays.length; attempt++) {
                        try {
                            return await query(args);
                        } catch (err: any) {
                            lastErr = err;
                            if (attempt < delays.length && isTransientDbError(err)) {
                                await new Promise((r) => setTimeout(r, delays[attempt]));
                                continue;
                            }
                            throw err;
                        }
                    }
                    throw lastErr;
                },
            },
        },
    });

    return extended as unknown as PrismaClient;
}

export const prisma: PrismaClient = globalForPrisma.prisma ?? createPrismaClient();

if (process.env.NODE_ENV !== "production") {
    globalForPrisma.prisma = prisma;
    globalForPrisma.prismaSchemaVersion = CURRENT_SCHEMA_VERSION;
}

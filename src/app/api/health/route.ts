import { databaseKind, sql } from "@/lib/server/db";
import { json, route } from "@/lib/server/http";

/** A Postgres SQLSTATE or Node network error code, which names the failure without revealing connection details. */
function failureReason(error: unknown) {
  if (error instanceof Error && error.message.startsWith("DATABASE_URL is not set")) return "database_url_missing";
  const code = (error as { code?: unknown })?.code;
  return typeof code === "string" && /^[A-Z0-9_]{2,32}$/.test(code) ? code : "unknown";
}

export const GET = route(async () => {
  try {
    await sql("select 1");
  } catch (error) {
    return json({ status: "error", database: databaseKind(), reason: failureReason(error) }, 503);
  }
  return json({ status: "ok", database: databaseKind(), time: new Date().toISOString() });
});

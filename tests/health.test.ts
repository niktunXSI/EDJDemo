import { describe, expect, it } from "vitest";
import { GET } from "@/app/api/health/route";

describe("health check", () => {
  it("reports the database it reached", async () => {
    const res = await GET();
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ status: "ok", database: "pglite" });
  });
});

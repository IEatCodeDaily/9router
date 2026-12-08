import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

vi.mock("../../open-sse/utils/proxyFetch.js", () => ({
  proxyAwareFetch: vi.fn(),
}));

import { proxyAwareFetch } from "../../open-sse/utils/proxyFetch.js";
import { getUsageForProvider } from "../../open-sse/services/usage.js";
import { USAGE_SUPPORTED_PROVIDERS } from "../../src/shared/constants/providers.js";

const jsonResponse = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

describe("getUsageForProvider(devin-cli)", () => {
  let dir;
  const prev = process.env.XDG_DATA_HOME;

  beforeEach(() => {
    vi.clearAllMocks();
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "devin-usage-"));
    fs.mkdirSync(path.join(dir, "devin"));
    fs.writeFileSync(
      path.join(dir, "devin", "credentials.toml"),
      'windsurf_api_key = "devin-test"\napi_server_url = "https://server.example"\n',
    );
    process.env.XDG_DATA_HOME = dir;
  });

  afterEach(() => {
    if (prev === undefined) delete process.env.XDG_DATA_HOME;
    else process.env.XDG_DATA_HOME = prev;
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("is listed for the quota dashboard", () => {
    expect(USAGE_SUPPORTED_PROVIDERS).toContain("devin-cli");
  });

  it("maps daily/weekly remaining percent", async () => {
    proxyAwareFetch.mockResolvedValueOnce(
      jsonResponse({
        planStatus: {
          planInfo: { planName: "Pro" },
          dailyQuotaRemainingPercent: 34,
          weeklyQuotaRemainingPercent: 55,
          dailyQuotaResetAtUnix: "1796803200",
          weeklyQuotaResetAtUnix: "1797148800",
        },
      }),
    );
    const usage = await getUsageForProvider({ provider: "devin-cli" });
    const [url, init] = proxyAwareFetch.mock.calls[0];
    expect(url).toBe("https://server.example/exa.seat_management_pb.SeatManagementService/GetPlanStatus");
    expect(init.headers["X-Auth-Token"]).toBe("devin-test");
    expect(usage.plan).toBe("Devin Pro");
    expect(usage.quotas.Daily).toMatchObject({ used: 66, total: 100, remainingPercentage: 34, resetAt: "2026-12-09T08:00:00.000Z" });
    expect(usage.quotas.Weekly).toMatchObject({ remainingPercentage: 55 });
  });

  it("reports missing credentials and rejected tokens", async () => {
    proxyAwareFetch.mockResolvedValueOnce(jsonResponse({}, 401));
    expect((await getUsageForProvider({ provider: "devin-cli" })).message).toMatch(/authentication failed/i);
    fs.rmSync(path.join(dir, "devin", "credentials.toml"));
    expect((await getUsageForProvider({ provider: "devin-cli" })).message).toMatch(/credentials not found/i);
  });
});

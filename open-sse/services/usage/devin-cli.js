/**
 * Devin CLI usage — the router has no stored connection for devin-cli (noAuth,
 * the spawned `devin acp` reads ~/.local/share/devin/credentials.toml itself),
 * so quota comes from the same file: POST {api_server_url}/…/GetPlanStatus with
 * X-Auth-Token = windsurf_api_key. Returns daily + weekly remaining percent.
 * One quota is shared by every Devin surface; [Free] models don't draw on it.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { proxyAwareFetch } from "../../utils/proxyFetch.js";
import { parseResetTime } from "./shared.js";

// Synthetic connection id the dashboard Limits page uses for this provider.
export const DEVIN_LOCAL_CONNECTION_ID = "devin-cli-local";

const PLAN_PATH = "/exa.seat_management_pb.SeatManagementService/GetPlanStatus";

function credentialsPath() {
  const base = process.env.XDG_DATA_HOME || path.join(os.homedir(), ".local", "share");
  return path.join(base, "devin", "credentials.toml");
}

function readCredentials() {
  let text;
  try { text = fs.readFileSync(credentialsPath(), "utf8"); } catch { return null; }
  const field = (k) => text.match(new RegExp(`^${k}\\s*=\\s*"([^"]*)"`, "m"))?.[1] || null;
  const key = field("windsurf_api_key");
  return key ? { key, server: field("api_server_url") || "https://server.codeium.com" } : null;
}

export function hasDevinCredentials() {
  return readCredentials() !== null;
}

function quotaRow(remainingPercent, resetAtUnix) {
  if (!Number.isFinite(remainingPercent)) return null;
  const remaining = Math.max(0, Math.min(100, remainingPercent));
  return {
    used: 100 - remaining,
    total: 100,
    remaining,
    remainingPercentage: remaining,
    resetAt: parseResetTime(Number(resetAtUnix) || null),
    unlimited: false,
  };
}

export async function getDevinCliUsage(proxyOptions = null) {
  const creds = readCredentials();
  if (!creds) return { message: "Devin CLI credentials not found. Run `devin auth login` on the router host." };

  try {
    const res = await proxyAwareFetch(
      creds.server.replace(/\/+$/, "") + PLAN_PATH,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Connect-Protocol-Version": "1",
          "X-Auth-Token": creds.key,
        },
        body: "{}",
      },
      proxyOptions,
    );
    if (res.status === 401 || res.status === 403) {
      return { message: "Devin CLI authentication failed. Run `devin auth login` on the router host." };
    }
    if (!res.ok) return { message: `Devin usage API error (${res.status}).` };

    const plan = (await res.json().catch(() => null))?.planStatus;
    if (!plan) return { message: "Devin usage response did not contain plan status." };

    const quotas = {};
    const daily = quotaRow(plan.dailyQuotaRemainingPercent, plan.dailyQuotaResetAtUnix);
    const weekly = quotaRow(plan.weeklyQuotaRemainingPercent, plan.weeklyQuotaResetAtUnix);
    if (daily) quotas.Daily = daily;
    if (weekly) quotas.Weekly = weekly;
    if (!Object.keys(quotas).length) return { message: "Devin usage response did not contain quota data." };

    return { plan: plan.planInfo?.planName ? `Devin ${plan.planInfo.planName}` : "Devin", quotas };
  } catch (error) {
    return { message: `Devin usage error: ${error.message}` };
  }
}

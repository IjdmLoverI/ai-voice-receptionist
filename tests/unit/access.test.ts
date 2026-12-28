import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { NextRequest } from "next/server";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as startCall } from "@/app/api/calls/route";
import { POST as resetDemo } from "@/app/api/demo/reset/route";
import { PUT as putSettings } from "@/app/api/settings/route";
import { demoBusinessSettings } from "@/core/demo/business";
import { createRuntime } from "@/core/runtime";
import { proxy } from "@/proxy";

vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

const dir = mkdtempSync(path.join(os.tmpdir(), "receptionist-"));

beforeEach(() => {
  vi.stubEnv("DATA_DIR", dir);
  vi.stubEnv("SEED_DEMO_DATA", "false");
  delete (globalThis as { __rl?: unknown }).__rl;
});
afterEach(() => vi.unstubAllEnvs());
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const basic = (password: string) => ({ authorization: `Basic ${Buffer.from(`owner:${password}`).toString("base64")}` });

function visit(target: string, method = "GET", headers: Record<string, string> = {}) {
  return proxy(new NextRequest(`http://app.local${target}`, { method, headers })).status;
}

describe("admin password", () => {
  it("asks for nothing when it is not set", () => {
    for (const target of ["/", "/calls", "/api/settings"]) expect(visit(target)).toBe(200);
  });

  it("covers the dashboard and its API, and accepts only the right password", () => {
    vi.stubEnv("ADMIN_PASSWORD", "correct horse: battery");
    for (const target of ["/", "/settings", "/bookings", "/calls", "/calls/1", "/inbox", "/api/settings", "/api/calls/1", "/api/export/vapi"]) {
      expect(visit(target)).toBe(401);
      expect(visit(target, "GET", basic("wrong"))).toBe(401);
      expect(visit(target, "GET", basic("correct horse: battery"))).toBe(200);
    }
    expect(visit("/api/settings", "PUT")).toBe(401);
    expect(visit("/api/demo/reset", "POST")).toBe(401);
    expect(visit("/api/calls", "POST")).toBe(401);
  });

  it("leaves the gateway and the tool webhooks to their own tokens", () => {
    vi.stubEnv("ADMIN_PASSWORD", "pw");
    vi.stubEnv("GATEWAY_TOKEN", "gw");
    const gateway = { authorization: "Bearer gw" };
    for (const target of ["/api/calls", "/api/calls/1/turns", "/api/calls/1/hangup"]) {
      expect(visit(target, "POST", gateway)).toBe(200);
      expect(visit(target, "POST", { authorization: "Bearer other" })).toBe(401);
    }
    expect(visit("/api/calls/1", "GET", gateway)).toBe(401);
    expect(visit("/api/settings", "PUT", gateway)).toBe(401);
    for (const target of ["/api/integrations/vapi/tools", "/api/integrations/retell/tools/find_appointments", "/api/tools/find_appointments"]) {
      expect(visit(target, "POST")).toBe(200);
    }
    expect(visit("/api/health")).toBe(200);
  });
});

describe("settings writes", () => {
  const save = () => putSettings(new Request("http://app.local/api/settings", { method: "PUT", body: JSON.stringify(demoBusinessSettings()) }));

  it("work in the keyless demo, and need ADMIN_PASSWORD once a live key is set", async () => {
    expect((await save()).status).toBe(200);
    vi.stubEnv("TWILIO_AUTH_TOKEN", "tok");
    const refused = await save();
    expect(refused.status).toBe(403);
    expect(await refused.json()).toMatchObject({ message: expect.stringContaining("ADMIN_PASSWORD") });
    vi.stubEnv("ADMIN_PASSWORD", "pw");
    expect((await save()).status).toBe(200);
  });
});

describe("demo reset", () => {
  it("runs only when DEMO_RESET is exactly true", async () => {
    const reset = () => resetDemo(new Request("http://app.local/api/demo/reset", { method: "POST" }));
    expect((await reset()).status).toBe(403);
    vi.stubEnv("DEMO_RESET", "1");
    expect((await reset()).status).toBe(403);
    vi.stubEnv("DEMO_RESET", "true");
    expect((await reset()).status).toBe(200);
  });
});

describe("browser calls with live keys", () => {
  const keys = { ANTHROPIC_API_KEY: "k", TWILIO_ACCOUNT_SID: "AC1", TWILIO_AUTH_TOKEN: "tok", TWILIO_PHONE_NUMBER: "+15035550100", DATA_DIR: dir };

  it("stay on the demo brain and the SMS outbox unless WEB_CALLS_LIVE is true", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("no network in tests"));
    const { agentFor, store } = createRuntime({ env: keys });
    expect(agentFor("web").brainKind).toBe("demo");
    expect(agentFor("phone").brainKind).toBe("anthropic");
    const { call } = await agentFor("web").startCall({ channel: "web" });
    for (const text of ["Can I leave a message for Priya?", "Please call me back", "Dana Whitfield", "503 555 0123"]) {
      await agentFor("web").handleTurn(call.id, { text });
    }
    expect(await store.read((db) => db.outbox[0])).toMatchObject({ kind: "message-receipt", provider: "outbox", status: "demo" });
    expect(fetchMock).not.toHaveBeenCalled();
    fetchMock.mockRestore();
    expect(createRuntime({ env: { ...keys, WEB_CALLS_LIVE: "true" } }).agentFor("web").brainKind).toBe("anthropic");
  });

  it("have a daily cap for all visitors together when live", async () => {
    vi.stubEnv("WEB_CALLS_PER_DAY", "2");
    const start = (address: string) =>
      startCall(new Request("http://app.local/api/calls", { method: "POST", headers: { "x-forwarded-for": address }, body: JSON.stringify({ channel: "web" }) }));
    for (const address of ["1.1.1.1", "2.2.2.2", "3.3.3.3"]) expect((await start(address)).status).toBe(201);
    vi.stubEnv("WEB_CALLS_LIVE", "true");
    expect((await start("4.4.4.4")).status).toBe(201);
    expect((await start("5.5.5.5")).status).toBe(201);
    expect((await start("6.6.6.6")).status).toBe(429);
  });
});

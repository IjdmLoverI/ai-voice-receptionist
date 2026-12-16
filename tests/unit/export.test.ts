import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildRetellAgent, buildVapiAssistant } from "@/core/export/platforms";
import { demoBusinessSettings } from "@/core/demo/business";
import { TOOL_NAMES } from "@/core/tools/specs";

const settings = demoBusinessSettings();
const appUrl = "https://receptionist.example.com";
const BUSINESS_TOOLS = TOOL_NAMES.filter((n) => n !== "transfer_call" && n !== "end_call");

describe("Vapi export", () => {
  const assistant = buildVapiAssistant(settings, { appUrl });

  it("carries the prompt, greeting and every tool", () => {
    expect(assistant.firstMessage).toBe(settings.greeting);
    expect(assistant.model.messages[0]!.content).toContain("Copper Fern Salon");
    const names = assistant.model.tools.map((t) => t.function.name);
    expect(names).toEqual([...BUSINESS_TOOLS, "transfer_call", "end_call"]);
  });

  it("points business tools at this app with a secret placeholder, and uses Vapi's transfer and end-call", () => {
    const fn = assistant.model.tools.find((t) => t.type === "function")! as { server: { url: string; secret: string } };
    expect(fn.server).toEqual({ url: `${appUrl}/api/integrations/vapi/tools`, secret: "<TOOLS_SECRET>" });
    const transfer = assistant.model.tools.find((t) => t.type === "transferCall") as { destinations: { number: string }[] };
    expect(transfer.destinations[0]!.number).toBe(settings.business.transferNumber);
    expect(assistant.model.tools.some((t) => t.type === "endCall")).toBe(true);
  });
});

describe("Retell export", () => {
  const { llm, agent } = buildRetellAgent(settings, { appUrl });

  it("defines custom functions per business tool plus built-in transfer and end-call", () => {
    const custom = llm.general_tools.filter((t) => t.type === "custom") as { name: string; url: string; headers: Record<string, string> }[];
    expect(custom.map((t) => t.name)).toEqual(BUSINESS_TOOLS);
    expect(custom[0]!.url).toBe(`${appUrl}/api/integrations/retell/tools/get_business_info`);
    expect(custom[0]!.headers["X-Tool-Secret"]).toBe("<TOOLS_SECRET>");
    expect(llm.general_tools.map((t) => t.type)).toContain("transfer_call");
    expect(agent.response_engine.type).toBe("retell-llm");
  });
});

describe("platform tool webhooks", () => {
  let dir: string;
  const env = { ...process.env };

  beforeAll(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "receptionist-export-"));
    process.env.DATA_DIR = dir;
    process.env.SEED_DEMO_DATA = "false";
    process.env.LLM_PROVIDER = "demo";
    process.env.TOOLS_SECRET = "tools-secret-for-tests";
  });

  afterAll(async () => {
    process.env = env;
    await rm(dir, { recursive: true, force: true });
  });

  it("answers Vapi tool-calls messages and rejects a wrong secret", async () => {
    const { POST } = await import("@/app/api/integrations/vapi/tools/route");
    const body = {
      message: {
        type: "tool-calls",
        call: { id: "vapi-call", customer: { number: "+15035550142" } },
        toolCallList: [{ id: "tc_1", type: "function", function: { name: "get_business_info", arguments: { topic: "parking" } } }],
      },
    };
    const denied = await POST(new Request("http://x/api", { method: "POST", headers: { "x-vapi-secret": "nope" }, body: JSON.stringify(body) }));
    expect(denied.status).toBe(401);
    const res = await POST(new Request("http://x/api", { method: "POST", headers: { "x-vapi-secret": "tools-secret-for-tests" }, body: JSON.stringify(body) }));
    const data = (await res.json()) as { results: { toolCallId: string; result: string }[] };
    expect(data.results[0]!.toolCallId).toBe("tc_1");
    expect(JSON.parse(data.results[0]!.result)).toMatchObject({ ok: true, answers: [{ answer: expect.stringContaining("parking") }] });
  });

  it("runs Retell custom functions with the caller's number", async () => {
    const { POST } = await import("@/app/api/integrations/retell/tools/[name]/route");
    const res = await POST(
      new Request("http://x/api", {
        method: "POST",
        headers: { "x-tool-secret": "tools-secret-for-tests" },
        body: JSON.stringify({ name: "find_appointments", args: {}, call: { from_number: "+15035550142" } }),
      }),
      { params: Promise.resolve({ name: "find_appointments" }) },
    );
    expect(await res.json()).toEqual({ ok: true, appointments: [] });
  });
});

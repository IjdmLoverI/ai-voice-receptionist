import Anthropic from "@anthropic-ai/sdk";
import OpenAI from "openai";
import { describe, expect, it } from "vitest";
import { Agent } from "@/core/agent/agent";
import { AnthropicBrain } from "@/core/llm/anthropic";
import { OpenAiBrain } from "@/core/llm/openai";
import { createBrain, describeIntegrations, llmProvider } from "@/core/runtime";
import { settings, testToolbox } from "./helpers";

const SAT = "2026-11-07T10:00";

interface Captured {
  url: string;
  headers: Headers;
  body: Record<string, unknown>;
}

/** A fetch that records requests and answers with queued JSON bodies; nothing leaves the process. */
function mockFetch(responses: unknown[]) {
  const requests: Captured[] = [];
  const fetchImpl = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    requests.push({ url, headers: new Headers(init?.headers), body: JSON.parse(String(init?.body ?? "{}")) });
    const next = responses.shift();
    if (next === undefined) throw new Error("unexpected request");
    return new Response(JSON.stringify(next), { status: 200, headers: { "content-type": "application/json", "request-id": "req_test" } });
  };
  return { fetchImpl: fetchImpl as typeof fetch, requests };
}

function claudeMessage(content: unknown[], stop_reason: string) {
  return {
    id: `msg_${Math.random().toString(36).slice(2)}`,
    type: "message",
    role: "assistant",
    model: "claude-opus-5-5",
    content,
    stop_reason,
    stop_sequence: null,
    usage: { input_tokens: 100, output_tokens: 20 },
  };
}

function setup(brain: AnthropicBrain | OpenAiBrain) {
  const box = testToolbox(SAT, settings());
  const agent = new Agent({ store: box.store, toolbox: box.toolbox, brain, now: box.now });
  return { ...box, agent };
}

describe("AnthropicBrain", () => {
  it("runs the tool loop, books through the toolbox and keeps history append-only", async () => {
    const thinking = { type: "thinking", thinking: "", signature: "sig_abc" };
    const { fetchImpl, requests } = mockFetch([
      claudeMessage([thinking, { type: "tool_use", id: "toolu_1", name: "check_availability", input: { service: "short-cut", date: "2026-11-10", time: "15:00" } }], "tool_use"),
      claudeMessage([{ type: "text", text: "Good news, 3 PM Tuesday is open with Maya. Shall I book it?" }], "end_turn"),
      claudeMessage(
        [
          {
            type: "tool_use",
            id: "toolu_2",
            name: "book_appointment",
            input: { service: "short-cut", start: "2026-11-10T15:00:00-08:00", staff: "Maya", customer_name: "Sam Rivera", customer_phone: "5035550142" },
          },
        ],
        "tool_use",
      ),
      claudeMessage([{ type: "text", text: "You're booked, Sam. A text is on its way." }], "end_turn"),
    ]);
    const client = new Anthropic({ apiKey: "test-key", fetch: fetchImpl, maxRetries: 0 });
    const h = setup(new AnthropicBrain({ client, model: "claude-opus-5-5" }));
    const { call } = await h.agent.startCall({ channel: "web" });

    const first = await h.agent.handleTurn(call.id, { text: "Short haircut next Tuesday at 3?" });
    expect(first.agentTurn.text).toMatch(/Shall I book it/);
    expect(first.events.map((e) => e.name)).toEqual(["check_availability"]);
    const second = await h.agent.handleTurn(call.id, {
      text: "Yes, Sam Rivera, 503 555 0142",
      interruption: { turnId: first.agentTurn.id, heardChars: 10 },
    });
    expect(second.agentTurn.text).toMatch(/booked/);
    expect(await h.store.read((db) => db.appointments.length)).toBe(1);

    const body = requests[0]!.body;
    expect(requests[0]!.url).toContain("/v1/messages");
    expect(requests[0]!.headers.get("anthropic-beta")).toContain("server-side-fallback-2026-07-01");
    expect(body).toMatchObject({ model: "claude-opus-5-5", fallbacks: "default", output_config: { effort: "low" } });
    expect((body.tools as { name: string }[]).map((t) => t.name)).toContain("book_appointment");
    expect((body.system as { cache_control?: unknown }[])[0]).toHaveProperty("cache_control");
    expect(JSON.stringify(body.system)).toContain("Saturday, November 7, 2026");

    // Request 3 replays everything before it unchanged, thinking block included.
    const third = requests[2]!.body.messages as { role: string; content: unknown }[];
    expect(third[1]).toEqual({ role: "assistant", content: [thinking, expect.objectContaining({ type: "tool_use", id: "toolu_1" })] });
    expect(third[2]).toMatchObject({ role: "user", content: [{ type: "tool_result", tool_use_id: "toolu_1", is_error: false }] });
    expect(third[4]).toEqual({ role: "user", content: expect.stringContaining("The caller interrupted your last reply") });
  });

  it("stops after a successful end_call and speaks a fallback goodbye when there is no text", async () => {
    const { fetchImpl, requests } = mockFetch([
      claudeMessage([{ type: "tool_use", id: "toolu_9", name: "end_call", input: {} }], "tool_use"),
      claudeMessage([{ type: "text", text: "Caller said goodbye without booking." }], "end_turn"),
    ]);
    const h = setup(new AnthropicBrain({ client: new Anthropic({ apiKey: "k", fetch: fetchImpl, maxRetries: 0 }) }));
    const { call } = await h.agent.startCall({ channel: "web" });
    const r = await h.agent.handleTurn(call.id, { text: "bye" });
    expect(r.ended).toBe(true);
    expect(r.agentTurn.text).toMatch(/Goodbye/);
    // One turn request; the second is the call-log summary written on hang-up.
    expect(requests).toHaveLength(2);
    expect(JSON.stringify(requests[1]!.body.messages)).toContain("Summarize this salon phone call");
    expect(r.call.summary).toBe("Caller said goodbye without booking.");
  });

  it("handles a refusal without running tools and leaves the refused turn out of the next request", async () => {
    const { fetchImpl, requests } = mockFetch([claudeMessage([], "refusal"), claudeMessage([{ type: "text", text: "We open at 9 AM." }], "end_turn")]);
    const h = setup(new AnthropicBrain({ client: new Anthropic({ apiKey: "k", fetch: fetchImpl, maxRetries: 0 }) }));
    const { call } = await h.agent.startCall({ channel: "web" });
    const r = await h.agent.handleTurn(call.id, { text: "something off-topic" });
    expect(r.agentTurn.text).toMatch(/front desk/);
    expect(r.events).toHaveLength(0);
    await h.agent.handleTurn(call.id, { text: "When do you open?" });
    expect(requests[1]!.body.messages).toEqual([{ role: "user", content: "When do you open?" }]);
  });

  it("falls back to an apology when the API fails", async () => {
    const failing = (async () => new Response(JSON.stringify({ type: "error", error: { type: "overloaded_error", message: "busy" } }), { status: 529 })) as typeof fetch;
    const h = setup(new AnthropicBrain({ client: new Anthropic({ apiKey: "k", fetch: failing, maxRetries: 0 }) }));
    const { call } = await h.agent.startCall({ channel: "web" });
    const r = await h.agent.handleTurn(call.id, { text: "hello" });
    expect(r.agentTurn.text).toMatch(/trouble on my end/);
  });
});

describe("OpenAiBrain", () => {
  it("runs function calling through the same tools", async () => {
    const { fetchImpl, requests } = mockFetch([
      {
        id: "c1",
        object: "chat.completion",
        created: 1,
        model: "gpt-5",
        choices: [
          {
            index: 0,
            finish_reason: "tool_calls",
            message: {
              role: "assistant",
              content: null,
              tool_calls: [{ id: "call_1", type: "function", function: { name: "get_business_info", arguments: '{"topic":"parking"}' } }],
            },
          },
        ],
      },
      {
        id: "c2",
        object: "chat.completion",
        created: 2,
        model: "gpt-5",
        choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content: "There's free street parking on Larkspur Avenue." } }],
      },
    ]);
    const h = setup(new OpenAiBrain({ client: new OpenAI({ apiKey: "test-key", fetch: fetchImpl, maxRetries: 0 }), model: "gpt-5" }));
    const { call } = await h.agent.startCall({ channel: "web" });
    const r = await h.agent.handleTurn(call.id, { text: "Where do I park?" });
    expect(r.agentTurn.text).toMatch(/street parking/);
    expect(r.events[0]).toMatchObject({ name: "get_business_info", ok: true });
    expect(requests[0]!.url).toContain("/chat/completions");
    const second = requests[1]!.body.messages as { role: string; tool_call_id?: string }[];
    expect(second.at(-1)).toMatchObject({ role: "tool", tool_call_id: "call_1" });
  });
});

describe("provider selection", () => {
  it("picks demo without keys and the configured provider with them", () => {
    expect(llmProvider({})).toBe("demo");
    expect(llmProvider({ ANTHROPIC_API_KEY: "x" })).toBe("anthropic");
    expect(llmProvider({ OPENAI_API_KEY: "x" })).toBe("openai");
    expect(llmProvider({ LLM_PROVIDER: "openai", ANTHROPIC_API_KEY: "x" })).toBe("demo");
    expect(llmProvider({ LLM_PROVIDER: "demo", ANTHROPIC_API_KEY: "x" })).toBe("demo");
    expect(createBrain({}).kind).toBe("demo");
  });

  it("describes integrations without exposing secrets", () => {
    const env = { ANTHROPIC_API_KEY: "sk-secret", TWILIO_ACCOUNT_SID: "AC1", TWILIO_AUTH_TOKEN: "tok-secret", TWILIO_PHONE_NUMBER: "+15035550100" };
    const list = describeIntegrations(env);
    expect(list.find((i) => i.id === "llm")).toMatchObject({ mode: "live", detail: "Anthropic · claude-opus-5-5" });
    expect(list.find((i) => i.id === "sms")).toMatchObject({ mode: "live" });
    expect(JSON.stringify(list)).not.toMatch(/secret/);
  });
});

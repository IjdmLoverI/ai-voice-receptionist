import type { Agent, ClientMetrics, StartCallInput, TurnInput } from "../core/agent/agent";
import type { CallControl as Control, CallStatus, Turn } from "../core/domain/types";

export interface AgentTurnResult {
  agentTurn: Turn;
  control?: Control;
  ended: boolean;
  status: CallStatus;
}

/** How the gateway reaches the agent: over HTTP to the web app, or in-process in tests. */
export interface AgentClient {
  start(input: StartCallInput): Promise<{ callId: string; greeting: Turn }>;
  turn(callId: string, input: TurnInput): Promise<AgentTurnResult>;
  hangup(callId: string, metrics?: ClientMetrics): Promise<void>;
}

export class HttpAgentClient implements AgentClient {
  private readonly fetchImpl: typeof fetch;

  constructor(private readonly config: { baseUrl: string; token?: string; fetch?: typeof fetch; timeoutMs?: number }) {
    this.fetchImpl = config.fetch ?? fetch;
  }

  private async post<T>(path: string, body: unknown): Promise<T> {
    const res = await this.fetchImpl(`${this.config.baseUrl.replace(/\/$/, "")}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${this.config.token ?? "local-dev"}` },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(this.config.timeoutMs ?? 15_000),
    });
    if (!res.ok) throw new Error(`Agent API ${path} returned ${res.status}`);
    return (await res.json()) as T;
  }

  start(input: StartCallInput) {
    return this.post<{ callId: string; greeting: Turn }>("/api/calls", input);
  }

  turn(callId: string, input: TurnInput) {
    return this.post<AgentTurnResult>(`/api/calls/${callId}/turns`, input);
  }

  async hangup(callId: string, metrics?: ClientMetrics) {
    await this.post(`/api/calls/${callId}/hangup`, { metrics });
  }
}

export class InProcessAgentClient implements AgentClient {
  constructor(private readonly agent: Agent) {}

  async start(input: StartCallInput) {
    const { call, greeting } = await this.agent.startCall(input);
    return { callId: call.id, greeting };
  }

  async turn(callId: string, input: TurnInput) {
    const r = await this.agent.handleTurn(callId, input);
    return { agentTurn: r.agentTurn, control: r.control, ended: r.ended, status: r.call.status };
  }

  async hangup(callId: string, metrics?: ClientMetrics) {
    await this.agent.endCall(callId, metrics);
  }
}

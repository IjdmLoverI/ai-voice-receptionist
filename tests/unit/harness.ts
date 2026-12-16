import { Agent, type TurnInput } from "@/core/agent/agent";
import { DemoBrain } from "@/core/dialog/policy";
import type { Appointment, Channel } from "@/core/domain/types";
import { settings, testToolbox } from "./helpers";

/** A demo-mode agent on an in-memory store, with a helper to play a conversation. */
export function demoAgent(nowIso: string, appointments: Appointment[] = []) {
  const box = testToolbox(nowIso, settings(), appointments);
  const agent = new Agent({ store: box.store, toolbox: box.toolbox, brain: new DemoBrain(), now: box.now });

  async function call(channel: Channel = "web", from?: string) {
    const { call, greeting } = await agent.startCall({ channel, from });
    return {
      id: call.id,
      greeting,
      say(text: string, extra: Partial<TurnInput> = {}) {
        return agent.handleTurn(call.id, { text, ...extra });
      },
    };
  }

  return { agent, store: box.store, call, setNow: box.setNow };
}

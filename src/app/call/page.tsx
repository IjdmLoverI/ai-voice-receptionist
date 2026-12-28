import type { Metadata } from "next";
import { CallConsole } from "@/components/call/call-console";
import { PageHeader } from "@/components/ui";
import { getRuntime, readDb } from "@/server/runtime";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Try a call" };

const SUGGESTIONS = [
  "I'd like a short haircut next Tuesday at 3pm",
  "What are your hours on Saturday?",
  "How much are highlights?",
  "I need to cancel my appointment",
  "Can I leave a message for Priya?",
  "Can I talk to a real person?",
];

const BRAIN_LABEL = { demo: "Demo NLU", anthropic: "Claude", openai: "OpenAI" } as const;

export default async function CallPage() {
  const db = await readDb();
  const { agentFor } = await getRuntime();
  return (
    <>
      <PageHeader
        title="Try a call"
        description="Talk to Fern, the AI receptionist. Hold the mic button to speak (Chrome, Edge and Safari support speech recognition) or type. Start talking while Fern speaks to interrupt."
      />
      <CallConsole
        businessName={db.settings.business.name}
        voice={db.settings.voice}
        brainLabel={BRAIN_LABEL[agentFor("web").brainKind]}
        suggestions={SUGGESTIONS}
      />
    </>
  );
}

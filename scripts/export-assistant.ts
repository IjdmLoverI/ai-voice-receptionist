/**
 * Writes the receptionist as Vapi and Retell JSON. Usage:
 *   npm run export:assistant -- --app-url https://receptionist.example.com [--out exports]
 * The tool secret stays a placeholder; paste the real TOOLS_SECRET in the platform UI.
 */
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { buildRetellAgent, buildVapiAssistant } from "../src/core/export/platforms";
import { createRuntime } from "../src/core/runtime";

function arg(name: string, fallback: string): string {
  const i = process.argv.indexOf(`--${name}`);
  return i !== -1 && process.argv[i + 1] ? process.argv[i + 1]! : fallback;
}

async function main() {
  const appUrl = arg("app-url", process.env.PUBLIC_APP_URL ?? "https://receptionist.example.com");
  const out = path.resolve(arg("out", "exports"));
  const { store } = createRuntime({ env: { ...process.env, LLM_PROVIDER: "demo" } });
  const settings = await store.read((db) => db.settings);
  await mkdir(out, { recursive: true });
  const files = {
    "vapi-assistant.json": buildVapiAssistant(settings, { appUrl, voiceId: process.env.ELEVENLABS_VOICE_ID }),
    "retell-agent.json": buildRetellAgent(settings, { appUrl }),
  };
  for (const [name, data] of Object.entries(files)) {
    await writeFile(path.join(out, name), `${JSON.stringify(data, null, 2)}\n`, "utf8");
    console.log(`wrote ${path.relative(process.cwd(), path.join(out, name))}`);
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});

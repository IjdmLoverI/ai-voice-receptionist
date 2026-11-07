/**
 * Rebuilds the fictional demo data in the local store (DATA_DIR, default .data):
 * scripted calls replayed through the demo agent, plus front-desk bookings.
 * Usage: npm run seed
 */
import { DateTime } from "luxon";
import { seedDemoData } from "../src/core/demo/seed";
import { createRuntime } from "../src/core/runtime";

async function main() {
  const { store } = createRuntime({ env: { ...process.env, LLM_PROVIDER: "demo" } });
  const result = await seedDemoData(store, DateTime.now());
  console.log(`Seeded ${result.calls} calls and ${result.appointments} appointments.`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});

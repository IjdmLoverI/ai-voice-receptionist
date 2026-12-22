import { DateTime } from "luxon";
import { sweepStaleCalls } from "@/core/agent/agent";
import { seedDemoData } from "@/core/demo/seed";
import type { Db } from "@/core/domain/types";
import { resetDue } from "./rate-limit";
import { createRuntime, type Runtime } from "@/core/runtime";

const cache = globalThis as unknown as { __receptionist?: { runtime: Runtime; ready: Promise<void> } };

const MAX_CALLS = 300;

/** One runtime per server process; the first request seeds the demo data if the store is empty. */
export async function getRuntime(): Promise<Runtime> {
  if (!cache.__receptionist) {
    const runtime = createRuntime();
    const ready = (async () => {
      const seeded = await runtime.store.read((db) => Boolean(db.meta.seededAt) || db.calls.length > 0);
      if (!seeded && process.env.SEED_DEMO_DATA !== "false") await seedDemoData(runtime.store, DateTime.now());
    })();
    cache.__receptionist = { runtime, ready };
  }
  try {
    await cache.__receptionist.ready;
  } catch (error) {
    cache.__receptionist = undefined;
    throw error;
  }
  const { runtime } = cache.__receptionist;
  const hours = Number(process.env.DEMO_RESET_HOURS);
  if (hours > 0 && (await runtime.store.read((db) => resetDue(db.meta.seededAt, new Date(), hours)))) {
    await seedDemoData(runtime.store, DateTime.now());
  }
  return runtime;
}

/** Fresh view of the data, closing calls that went quiet and keeping the log bounded. */
export async function readDb(): Promise<Readonly<Db>> {
  const { store } = await getRuntime();
  const needsSweep = await store.read((db) => db.calls.some((c) => c.status === "active") || db.calls.length > MAX_CALLS);
  if (needsSweep) {
    await store.update((db) => {
      sweepStaleCalls(db.calls, DateTime.now());
      if (db.calls.length > MAX_CALLS) db.calls.length = MAX_CALLS;
    });
  }
  return store.read((db) => db);
}

export async function resetDemoData(): Promise<void> {
  const { store } = await getRuntime();
  await seedDemoData(store, DateTime.now());
}

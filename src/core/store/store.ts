import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import type { BusinessSettings, Db } from "../domain/types";

export interface Store {
  read<T>(fn: (db: Readonly<Db>) => T): Promise<T>;
  /** Runs `fn` on the latest data under a lock and persists the result. */
  update<T>(fn: (db: Db) => T | Promise<T>): Promise<T>;
}

export function emptyDb(settings: BusinessSettings, createdAt: string): Db {
  return { version: 1, meta: { createdAt }, settings, appointments: [], calls: [], messages: [], outbox: [] };
}

class Mutex {
  private tail: Promise<unknown> = Promise.resolve();

  run<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.tail.then(fn, fn);
    this.tail = next.catch(() => undefined);
    return next;
  }
}

export class MemoryStore implements Store {
  private db: Db;
  private readonly mutex = new Mutex();

  constructor(db: Db) {
    this.db = structuredClone(db);
  }

  async read<T>(fn: (db: Readonly<Db>) => T): Promise<T> {
    return fn(structuredClone(this.db));
  }

  update<T>(fn: (db: Db) => T | Promise<T>): Promise<T> {
    return this.mutex.run(async () => {
      const draft = structuredClone(this.db);
      const result = await fn(draft);
      this.db = draft;
      return result;
    });
  }
}

// One mutex per file for the whole process; Next.js can load this module more than once.
const globalLocks = globalThis as unknown as { __receptionistLocks?: Map<string, Mutex> };

function lockFor(file: string): Mutex {
  globalLocks.__receptionistLocks ??= new Map();
  let lock = globalLocks.__receptionistLocks.get(file);
  if (!lock) {
    lock = new Mutex();
    globalLocks.__receptionistLocks.set(file, lock);
  }
  return lock;
}

async function renameWithRetry(from: string, to: string): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    try {
      await rename(from, to);
      return;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      // Windows reports EPERM/EBUSY while a scanner or reader holds the file for a moment.
      if (attempt >= 5 || (code !== "EPERM" && code !== "EBUSY" && code !== "EACCES")) throw error;
      await new Promise((r) => setTimeout(r, 20 * (attempt + 1)));
    }
  }
}

/** A JSON file with atomic writes. Fine for a demo or a single small location; swap for a database later. */
export class JsonFileStore implements Store {
  private readonly lock: Mutex;

  constructor(
    private readonly file: string,
    private readonly initial: () => Db,
  ) {
    this.lock = lockFor(path.resolve(file));
  }

  private async load(): Promise<Db> {
    try {
      return JSON.parse(await readFile(this.file, "utf8")) as Db;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      const db = this.initial();
      await this.save(db);
      return db;
    }
  }

  private async save(db: Db): Promise<void> {
    await mkdir(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.${process.pid}.${Date.now()}.tmp`;
    await writeFile(tmp, JSON.stringify(db, null, 2), "utf8");
    await renameWithRetry(tmp, this.file);
  }

  read<T>(fn: (db: Readonly<Db>) => T): Promise<T> {
    return this.lock.run(async () => fn(await this.load()));
  }

  update<T>(fn: (db: Db) => T | Promise<T>): Promise<T> {
    return this.lock.run(async () => {
      const db = await this.load();
      const result = await fn(db);
      await this.save(db);
      return result;
    });
  }
}

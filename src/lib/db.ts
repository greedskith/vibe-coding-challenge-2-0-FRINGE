import { getMongoClient, resetMongoClient } from "./mongodb";
import { Db } from "mongodb";
import { getLocalDb } from "./local-db";

export class DatabaseUnavailableError extends Error {
  constructor(message = "Database is currently unavailable") {
    super(message);
    this.name = "DatabaseUnavailableError";
  }
}

let cachedDb: Db | null = null;

async function connectAndPing(): Promise<Db> {
  const client = await getMongoClient();
  const db = client.db("academy-desk");
  await db.command({ ping: 1 });
  cachedDb = db;
  return cachedDb;
}

export async function getDb(): Promise<Db> {
  if (process.env.FORCE_LOCAL_DB === "true") {
    return getLocalDb() as unknown as Db;
  }

  const uri = process.env.MONGODB_URI;
  const allowLocal =
    process.env.ALLOW_LOCAL_DB === "true" || process.env.NODE_ENV === "test";

  if (!uri) {
    if (allowLocal) {
      return getLocalDb() as unknown as Db;
    }
    throw new DatabaseUnavailableError(
      'Database unavailable: "MONGODB_URI" is not configured'
    );
  }

  if (cachedDb) {
    try {
      await cachedDb.command({ ping: 1 });
      return cachedDb;
    } catch {
      cachedDb = null;
      resetMongoClient();
    }
  }

  try {
    return await connectAndPing();
  } catch (firstErr: unknown) {
    // Retry once on transient failure after resetting client
    cachedDb = null;
    resetMongoClient();
    try {
      return await connectAndPing();
    } catch (retryErr: unknown) {
      const msg =
        retryErr instanceof Error
          ? retryErr.message
          : firstErr instanceof Error
            ? firstErr.message
            : String(retryErr);
      throw new DatabaseUnavailableError(`Database unavailable: ${msg}`);
    }
  }
}

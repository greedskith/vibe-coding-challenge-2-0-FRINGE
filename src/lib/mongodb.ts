import { MongoClient } from "mongodb";

const baseOptions = {
  maxPoolSize: 10,
  serverSelectionTimeoutMS: 15000,
  connectTimeoutMS: 15000,
};

function getClientOptions(uri: string) {
  return {
    maxPoolSize: baseOptions.maxPoolSize,
    ...(uri.includes("serverSelectionTimeoutMS=")
      ? {}
      : { serverSelectionTimeoutMS: baseOptions.serverSelectionTimeoutMS }),
    ...(uri.includes("connectTimeoutMS=")
      ? {}
      : { connectTimeoutMS: baseOptions.connectTimeoutMS }),
  };
}

let cachedClient: MongoClient | null = null;

export function resetMongoClient(): void {
  const globalWithMongo = global as typeof globalThis & {
    _mongoClientPromise?: Promise<MongoClient>;
    _mongoClient?: MongoClient;
  };

  if (cachedClient) {
    cachedClient.close().catch(() => {});
  } else if (globalWithMongo._mongoClient) {
    globalWithMongo._mongoClient.close().catch(() => {});
  }

  cachedClient = null;
  delete globalWithMongo._mongoClient;
  delete globalWithMongo._mongoClientPromise;
}

export async function getMongoClient(): Promise<MongoClient> {
  const uri = process.env.MONGODB_URI;
  if (!uri) {
    throw new Error('Missing environment variable: "MONGODB_URI"');
  }

  if (cachedClient) {
    return cachedClient;
  }

  const globalWithMongo = global as typeof globalThis & {
    _mongoClientPromise?: Promise<MongoClient>;
    _mongoClient?: MongoClient;
  };

  if (globalWithMongo._mongoClient) {
    cachedClient = globalWithMongo._mongoClient;
    return cachedClient;
  }

  if (!globalWithMongo._mongoClientPromise) {
    const client = new MongoClient(uri, getClientOptions(uri));
    globalWithMongo._mongoClientPromise = client
      .connect()
      .then((connectedClient) => {
        globalWithMongo._mongoClient = connectedClient;
        cachedClient = connectedClient;
        return connectedClient;
      })
      .catch((err) => {
        // Clear on failure so next call can retry
        delete globalWithMongo._mongoClientPromise;
        delete globalWithMongo._mongoClient;
        cachedClient = null;
        throw err;
      });
  }

  return globalWithMongo._mongoClientPromise;
}

const initialUri = process.env.MONGODB_URI;
const clientPromise: Promise<MongoClient> = initialUri
  ? getMongoClient()
  : Promise.reject(new Error('Missing environment variable: "MONGODB_URI"'));

// Suppress unhandled rejection if not consumed immediately
clientPromise.catch(() => {});

export default clientPromise;

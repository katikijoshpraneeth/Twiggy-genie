import { Pool } from '@neondatabase/serverless';
import { drizzle } from 'drizzle-orm/neon-serverless';
import * as schema from './schema';

const globalForDb = globalThis as unknown as {
  __twiggyPool?: Pool;
  __twiggyDb?: ReturnType<typeof drizzle<typeof schema>>;
};

export function getDb() {
  if (globalForDb.__twiggyDb) {
    return globalForDb.__twiggyDb;
  }
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error('DATABASE_URL environment variable is required.');
  }
  const pool =
    globalForDb.__twiggyPool ??
    new Pool({
      connectionString,
      max: 5,
    });
  globalForDb.__twiggyPool = pool;
  const db = drizzle(pool, { schema });
  globalForDb.__twiggyDb = db;
  return db;
}

export type Database = ReturnType<typeof getDb>;

import { Pool } from '@neondatabase/serverless';
import { drizzle } from 'drizzle-orm/neon-serverless';
import * as schema from './schema';

const globalForDb = globalThis as unknown as {
  __twiggyPool?: Pool;
};

export function getDb() {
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
  if (process.env.NODE_ENV !== 'production') {
    globalForDb.__twiggyPool = pool;
  }
  return drizzle(pool, { schema });
}

export type Database = ReturnType<typeof getDb>;

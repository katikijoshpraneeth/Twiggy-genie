import { getDb } from '@/db';
import { DrizzleCommerceRepository } from './drizzle-repository';
import { CommerceService } from './service';

export function getCommerceService(): CommerceService {
  const db = getDb();
  const repo = new DrizzleCommerceRepository(db);
  return new CommerceService(repo);
}

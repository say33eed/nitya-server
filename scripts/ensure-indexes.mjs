import console from 'node:console';
import { MongoClient } from 'mongodb';
import { ensureIndexes } from '../src/indexes.ts';
import process from 'node:process';

if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is required.');
const client = new MongoClient(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 10000 });
try {
  await ensureIndexes(client.db(process.env.MONGODB_DB || 'nitya'));
  console.log('Application indexes verified.');
} finally {
  await client.close();
}

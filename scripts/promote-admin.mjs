import process from 'node:process';
import console from 'node:console';
import { MongoClient } from 'mongodb';

const email = process.argv[2]?.trim().toLowerCase();
if (!email || !email.includes('@') || !process.env.MONGODB_URI) {
  throw new Error('Usage: node --env-file-if-exists=.env scripts/promote-admin.mjs EMAIL');
}
const client = new MongoClient(process.env.MONGODB_URI);
try {
  const db = client.db(process.env.MONGODB_DB || 'nitya');
  const user = await db.collection('user').findOne({ email }, { projection: { _id: 1 } });
  if (!user) throw new Error('Register the account before promoting it.');
  await db
    .collection('user')
    .updateOne(
      { _id: user._id },
      { $set: { role: 'admin', active: true }, $unset: { storeId: '' } },
    );
  console.log('Existing account promoted to admin.');
} finally {
  await client.close();
}

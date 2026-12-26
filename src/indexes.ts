import type { Db } from 'mongodb';

export async function ensureIndexes(db: Db) {
  await db.collection('cart').createIndex({ userId: 1, productId: 1 });
  await db.collection('products').createIndex({ storeId: 1, name: 1 });
  await db.collection('products').createIndex({ category: 1, _id: 1 });
  await db.collection('orders').createIndex({ customerId: 1, createdAt: -1, _id: -1 });
  await db.collection('orders').createIndex({ storeId: 1, createdAt: -1, _id: -1 });
  await db.collection('transactions').createIndex({ status: 1, createdAt: -1, _id: -1 });
  await db.collection('transactions').createIndex({ createdAt: -1, _id: -1 });
  await db
    .collection('checkouts')
    .createIndex({ state: 1, method: 1, nextCheckAt: 1, createdAt: 1 });
  await db.collection('admin_audit').createIndex({ createdAt: -1, _id: -1 });
}

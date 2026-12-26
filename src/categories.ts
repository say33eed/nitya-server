import { MongoServerError, type ClientSession, type Db, type MongoClient } from 'mongodb';

export const miscellaneous = 'Miscellaneous';
export const categoryIcons = [
  'basket',
  'carrot',
  'apple',
  'wheat',
  'milk',
  'egg',
  'pot',
  'fish',
  'beef',
  'bean',
  'drink',
  'grid',
] as const;
type StoredCategory = {
  _id: string;
  ownerStoreId: string | null;
  image: string | null;
  icon: string | null;
};
export type Category = {
  name: string;
  ownerStoreId: string | null;
  image: string | null;
  cover: string | null;
  icon: string | null;
  count: number;
  stored: boolean;
};
export const categoryKey = (name: string) => name.trim().normalize('NFKC').toLowerCase();
export const protectedCategory = (name: string) => categoryKey(name) === categoryKey(miscellaneous);

export function categoryStore(db: Db) {
  return db.collection<StoredCategory>('categories');
}

export async function listCategories(db: Db, session?: ClientSession): Promise<Category[]> {
  // Legacy name-based products remain compatible without a destructive migration.
  const rows = await db
    .collection('products')
    .aggregate<{
      _id: string;
      stores: (string | null)[];
      count: number;
      image?: string;
    }>(
      [
        { $match: { category: { $type: 'string', $ne: '' } } },
        { $sort: { stock: -1, _id: 1 } },
        {
          $group: {
            _id: '$category',
            stores: { $addToSet: { $ifNull: ['$storeId', null] } },
            count: { $sum: 1 },
            image: { $first: '$image' },
          },
        },
      ],
      { session },
    )
    .toArray();
  const stored = await categoryStore(db).find({}, { session }).toArray();
  const result = new Map<string, Category>();
  for (const row of rows) {
    result.set(row._id, {
      name: row._id,
      ownerStoreId: row.stores.length === 1 ? (row.stores[0] ?? null) : null,
      image: row.image ?? null,
      cover: null,
      icon: null,
      count: row.count,
      stored: false,
    });
  }
  for (const row of stored) {
    const legacy = result.get(row._id);
    result.set(row._id, {
      name: row._id,
      // A category with cross-store products is shared even if old metadata says otherwise.
      ownerStoreId: legacy && legacy.ownerStoreId !== row.ownerStoreId ? null : row.ownerStoreId,
      image: row.image ?? legacy?.image ?? null,
      cover: row.image,
      icon: row.icon,
      count: legacy?.count ?? 0,
      stored: true,
    });
  }
  if (!result.has(miscellaneous))
    result.set(miscellaneous, {
      name: miscellaneous,
      ownerStoreId: null,
      image: null,
      cover: null,
      icon: 'basket',
      count: 0,
      stored: false,
    });
  for (const row of result.values()) if (protectedCategory(row.name)) row.ownerStoreId = null;
  return [...result.values()].sort((a, b) => a.name.localeCompare(b.name));
}

export const canUseCategory = (row: Category, storeId: string) =>
  row.ownerStoreId === null || row.ownerStoreId === storeId;
export const canManageCategory = (row: Category, storeId: string | null) =>
  storeId === null || row.ownerStoreId === storeId;
export const publicCategories = (rows: Category[]) =>
  rows
    .filter((row) => row.count > 0 || (row.stored && !protectedCategory(row.name)))
    .map(({ name, image, icon, count }) => ({ name, image, icon, count }));

// All category mutations and product category writes use the same DB lock and transaction.
export async function categoryTransaction<T>(
  db: Db,
  client: MongoClient,
  operation: (session: ClientSession) => Promise<T>,
): Promise<T> {
  const guards = db.collection<{ _id: string; revision: number }>('category_guards');
  try {
    await guards.updateOne(
      { _id: 'catalogue' },
      { $setOnInsert: { revision: 0 } },
      { upsert: true },
    );
  } catch (error) {
    if (!(error instanceof MongoServerError && error.code === 11000)) throw error;
  }
  return client.withSession((session) =>
    session.withTransaction(async () => {
      await guards.updateOne({ _id: 'catalogue' }, { $inc: { revision: 1 } }, { session });
      const legacy = (await listCategories(db, session)).filter(
        (row) => !row.stored && !protectedCategory(row.name),
      );
      if (legacy.length) {
        await categoryStore(db).bulkWrite(
          legacy.map((row) => ({
            updateOne: {
              filter: { _id: row.name },
              update: { $setOnInsert: { ownerStoreId: row.ownerStoreId, image: null, icon: null } },
              upsert: true,
            },
          })),
          { session },
        );
      }
      return operation(session);
    }),
  );
}

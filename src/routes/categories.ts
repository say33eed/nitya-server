import { Router } from 'express';
import type { Db, MongoClient, ClientSession } from 'mongodb';
import { z } from 'zod';
import type { Auth } from '../auth.ts';
import { requireRole } from '../middleware/access.ts';
import {
  categoryIcons,
  categoryKey,
  categoryStore,
  categoryTransaction,
  canManageCategory,
  canUseCategory,
  listCategories,
  miscellaneous,
  protectedCategory,
} from '../categories.ts';

const name = z
  .string()
  .trim()
  .min(2)
  .max(60)
  .refine((value) => !/\p{Cc}/u.test(value));
const schema = z.object({
  name,
  original: name.optional(),
  image: z.url().max(2000).nullable(),
  icon: z.enum(categoryIcons).nullable(),
});
type Result = { status: number; message: string; moved?: number };

export function categoryManagement(
  auth: Auth,
  db: Db,
  client: MongoClient,
  role: 'manager' | 'admin',
) {
  const router = Router();
  router.use(requireRole(auth, role));
  const products = db.collection('products');
  router.get('/', async (_req, res) => {
    const storeId: string | null = role === 'admin' ? null : res.locals.user.storeId;
    const rows = await listCategories(db);
    res.json({
      data: rows
        .filter((row) => storeId === null || canUseCategory(row, storeId))
        .map((row) => ({
          name: row.name,
          image: row.image,
          cover: row.cover,
          icon: row.icon,
          count: row.count,
          editable: canManageCategory(row, storeId),
          protected: protectedCategory(row.name),
          scope:
            row.ownerStoreId === null ? 'Shared' : storeId === null ? 'Store-owned' : 'Your store',
        })),
    });
  });
  router.get('/images', async (_req, res) => {
    const match = role === 'admin' ? {} : { storeId: res.locals.user.storeId as string };
    const rows = await products
      .find(match, { projection: { name: 1, image: 1, images: 1 } })
      .sort({ name: 1 })
      .toArray();
    const images = new Map<string, string>();
    for (const row of rows) {
      for (const url of [row.image, ...(Array.isArray(row.images) ? row.images : [])]) {
        if (typeof url === 'string' && /^https?:\/\//i.test(url)) images.set(url, String(row.name));
      }
    }
    res.json({ data: [...images].map(([url, label]) => ({ url, label })) });
  });
  async function save(
    body: unknown,
    storeId: string | null,
    editing: boolean,
    session: ClientSession,
  ): Promise<Result> {
    const parsed = schema.safeParse(body);
    if (!parsed.success || (editing && !parsed.data.original))
      return { status: 400, message: 'Check the category name, cover and icon.' };
    const { name: next, original, image, icon } = parsed.data;
    const rows = await listCategories(db, session);
    const current = editing ? rows.find((row) => row.name === original) : undefined;
    if (editing && !current) return { status: 404, message: 'Category no longer exists.' };
    if (current && !canManageCategory(current, storeId))
      return { status: 403, message: 'This category is managed by an administrator.' };
    if (
      (current && protectedCategory(current.name) && next !== current.name) ||
      (protectedCategory(next) && next !== current?.name)
    )
      return { status: 400, message: 'Miscellaneous is a reserved category.' };
    if (
      next !== current?.name &&
      rows.some((row) => row.name !== current?.name && categoryKey(row.name) === categoryKey(next))
    )
      return { status: 409, message: 'A category with this name already exists.' };
    if (image && image !== current?.cover) {
      const url = new URL(image);
      const cloud = process.env.CLOUDINARY_CLOUD_NAME?.trim();
      const uploaded =
        !!cloud &&
        url.protocol === 'https:' &&
        url.hostname === 'res.cloudinary.com' &&
        url.pathname.startsWith(`/${cloud}/image/upload/`);
      const existing =
        /^https?:\/\//i.test(image) &&
        (await products.findOne(
          {
            ...(storeId === null ? {} : { storeId }),
            $or: [{ image }, { images: image }],
          },
          { session, projection: { _id: 1 } },
        ));
      if (!uploaded && !existing)
        return { status: 400, message: 'Choose an existing product image or upload a cover.' };
    }
    const ownerStoreId = current ? current.ownerStoreId : storeId;
    if (current && current.name !== next) {
      await products.updateMany(
        { category: current.name },
        { $set: { category: next } },
        { session },
      );
      await categoryStore(db).deleteOne({ _id: current.name }, { session });
    }
    await categoryStore(db).updateOne(
      { _id: next },
      { $set: { ownerStoreId, image, icon } },
      { upsert: true, session },
    );
    return {
      status: editing ? 200 : 201,
      message: editing ? 'Category updated.' : 'Category created.',
    };
  }
  for (const method of ['post', 'patch'] as const) {
    router[method]('/', async (req, res) => {
      const storeId: string | null = role === 'admin' ? null : res.locals.user.storeId;
      const result = await categoryTransaction(db, client, (session) =>
        save(req.body, storeId, method === 'patch', session),
      );
      res
        .status(result.status)
        .json(
          result.status >= 400
            ? { error: { message: result.message } }
            : { data: { message: result.message } },
        );
    });
  }
  router.delete('/', async (req, res) => {
    const storeId: string | null = role === 'admin' ? null : res.locals.user.storeId;
    const result = await categoryTransaction(db, client, async (session): Promise<Result> => {
      const parsed = name.safeParse(req.body?.name);
      if (!parsed.success) return { status: 400, message: 'Invalid category.' };
      const current = (await listCategories(db, session)).find((row) => row.name === parsed.data);
      if (!current) return { status: 404, message: 'Category no longer exists.' };
      if (protectedCategory(current.name))
        return { status: 400, message: 'Miscellaneous cannot be deleted.' };
      if (!canManageCategory(current, storeId))
        return { status: 403, message: 'This category is managed by an administrator.' };
      const moved = await products.updateMany(
        { category: current.name },
        { $set: { category: miscellaneous } },
        { session },
      );
      await categoryStore(db).deleteOne({ _id: current.name }, { session });
      return { status: 200, message: 'Category deleted.', moved: moved.modifiedCount };
    });
    res
      .status(result.status)
      .json(result.status >= 400 ? { error: { message: result.message } } : { data: result });
  });
  return router;
}

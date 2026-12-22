import { Router } from 'express';
import { randomUUID } from 'node:crypto';
import type { Db } from 'mongodb';
import { z } from 'zod';
import type { Auth } from '../auth.ts';
import { requireRole } from '../middleware/access.ts';

const money = z
  .number()
  .positive()
  .max(1000000)
  .refine((n) => Math.abs(n * 100 - Math.round(n * 100)) < 0.00001);
const schema = z.object({
  name: z.string().trim().min(2).max(120),
  description: z.string().trim().min(1).max(3000),
  category: z.string().trim().min(2).max(60),
  storeName: z.string().trim().min(2).max(120),
  unit: z.string().trim().min(1).max(40),
  price: money,
  discountedPrice: money.nullable(),
  stock: z.number().int().min(0).max(1000000),
  image: z.url().max(2000),
  images: z.array(z.url().max(2000)).min(1).max(10),
});
type Product = Omit<z.infer<typeof schema>, 'discountedPrice'> & {
  _id: string;
  storeId: string;
  discount: number;
  createdAt: Date;
};
export function managerProducts(auth: Auth, db: Db) {
  const router = Router();
  const products = db.collection<Product>('products');
  router.use(requireRole(auth, 'manager'));
  router.get('/', async (_req, res) => {
    const storeId: string = res.locals.user.storeId;
    const [categories, existing] = await Promise.all([
      products.distinct('category'),
      products.findOne({ storeId }, { projection: { storeName: 1 } }),
    ]);
    res.json({
      data: {
        categories: categories.filter((c) => typeof c === 'string' && c.trim()).sort(),
        storeName: existing?.storeName ?? '',
      },
    });
  });
  router.get('/list', async (_req, res) => {
    res.json({
      data: await products.find({ storeId: res.locals.user.storeId }).sort({ name: 1 }).toArray(),
    });
  });
  router.post('/', async (req, res) => {
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: { message: 'Check all product fields and prices.' } });
      return;
    }
    const { discountedPrice, ...fields } = parsed.data;
    const cloud = process.env.CLOUDINARY_CLOUD_NAME?.trim();
    const validImage = (value: string) => {
      const url = new URL(value);
      return (
        !!cloud &&
        url.protocol === 'https:' &&
        url.hostname === 'res.cloudinary.com' &&
        url.pathname.startsWith(`/${cloud}/image/upload/`)
      );
    };
    if (
      !fields.images.includes(fields.image) ||
      new Set(fields.images).size !== fields.images.length ||
      !fields.images.every(validImage) ||
      (discountedPrice !== null && discountedPrice >= fields.price)
    ) {
      res.status(400).json({ error: { message: 'Check the image gallery and discounted price.' } });
      return;
    }
    const storeId: string = res.locals.user.storeId;
    const existing = await products.findOne({ storeId }, { projection: { storeName: 1 } });
    const category =
      (await products.distinct('category')).find(
        (c) => c.toLowerCase() === fields.category.toLowerCase(),
      ) ?? fields.category;
    const product: Product = {
      ...fields,
      category,
      storeName: existing?.storeName ?? fields.storeName,
      storeId,
      _id: randomUUID(),
      discount: discountedPrice === null ? 0 : (1 - discountedPrice / fields.price) * 100,
      createdAt: new Date(),
    };
    await products.insertOne(product);
    res.status(201).json({ data: product });
  });
  router.patch('/:id', async (req, res) => {
    const filter = { _id: req.params.id, storeId: res.locals.user.storeId as string };
    const existing = await products.findOne(filter);
    if (!existing) {
      res.status(404).json({ error: { message: 'Product not found.' } });
      return;
    }
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: { message: 'Check all product fields and prices.' } });
      return;
    }
    const { discountedPrice, ...fields } = parsed.data;
    const cloud = process.env.CLOUDINARY_CLOUD_NAME?.trim();
    const previous = new Set([existing.image, ...(existing.images ?? [])]);
    const validImage = (value: string) => {
      const url = new URL(value);
      return (
        previous.has(value) ||
        (!!cloud &&
          url.protocol === 'https:' &&
          url.hostname === 'res.cloudinary.com' &&
          url.pathname.startsWith(`/${cloud}/image/upload/`))
      );
    };
    if (
      !fields.images.includes(fields.image) ||
      new Set(fields.images).size !== fields.images.length ||
      !fields.images.every(validImage) ||
      (discountedPrice !== null && discountedPrice >= fields.price)
    ) {
      res.status(400).json({ error: { message: 'Check the image gallery and discounted price.' } });
      return;
    }
    const category =
      (await products.distinct('category')).find(
        (c) => c.toLowerCase() === fields.category.toLowerCase(),
      ) ?? fields.category;
    const updated = await products.findOneAndUpdate(
      filter,
      {
        $set: {
          ...fields,
          category,
          storeName: existing.storeName,
          discount: discountedPrice === null ? 0 : (1 - discountedPrice / fields.price) * 100,
        },
      },
      { returnDocument: 'after' },
    );
    if (!updated) {
      res.status(404).json({ error: { message: 'Product not found.' } });
      return;
    }
    res.json({ data: updated });
  });
  router.delete('/:id', async (req, res) => {
    const result = await products.deleteOne({
      _id: req.params.id,
      storeId: res.locals.user.storeId as string,
    });
    if (!result.deletedCount) {
      res.status(404).json({ error: { message: 'Product not found.' } });
      return;
    }
    res.json({ data: { deleted: true } });
  });
  return router;
}

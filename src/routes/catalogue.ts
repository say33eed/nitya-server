import { Router } from 'express';
import type { Db } from 'mongodb';
import type { Auth } from '../auth.ts';
import { requireRole } from '../middleware/access.ts';

type Product = {
  _id: string;
  name: string;
  description?: string;
  storeId: string;
  storeName: string;
  category: string;
  unit: string;
  price: number;
  discount: number;
  stock: number;
  image: string;
};
type CartItem = { _id: string; userId: string; productId: string; quantity: number };

export function catalogue(auth: Auth, db: Db) {
  const router = Router();
  const products = db.collection<Product>('products');
  const cart = db.collection<CartItem>('cart');
  router.get('/basket-products', async (_req, res) => {
    res.json({
      data: await products
        .find({ stock: { $gt: 0 }, price: { $gt: 0 }, discount: { $gte: 0, $lte: 100 } })
        .sort({ _id: 1 })
        .toArray(),
    });
  });
  router.get('/categories', async (_req, res) => {
    const data = await products
      .aggregate([
        { $match: { category: { $type: 'string', $ne: '' } } },
        { $sort: { stock: -1, _id: 1 } },
        { $group: { _id: '$category', count: { $sum: 1 }, image: { $first: '$image' } } },
        { $project: { _id: 0, name: '$_id', count: 1, image: 1 } },
        { $sort: { name: 1 } },
      ])
      .toArray();
    res.json({ data });
  });
  router.get('/market', async (req, res) => {
    const get = (key: string) =>
      typeof req.query[key] === 'string' ? req.query[key].slice(0, 160) : '';
    const match: Record<string, unknown> = {};
    const search = get('search').trim();
    if (search) {
      const escaped = search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      match.$or = ['name', 'category', 'storeName'].map((field) => ({
        [field]: { $regex: escaped, $options: 'i' },
      }));
    }
    if (get('category')) match.category = get('category');
    if (get('store')) match.storeName = get('store');
    if (get('discount') === '1') match.discount = { $gt: 0 };
    if (get('stock') === '1') match.stock = { $gt: 0 };
    const price: Record<string, number> = {};
    for (const [key, op] of [
      ['min', '$gte'],
      ['max', '$lte'],
    ] as const) {
      const value = Number(get(key));
      if (get(key) && Number.isFinite(value) && value >= 0) price[op] = value;
    }
    const sort: Record<string, 1 | -1> =
      get('sort') === 'low'
        ? { effectivePrice: 1, _id: 1 }
        : get('sort') === 'high'
          ? { effectivePrice: -1, _id: 1 }
          : get('sort') === 'discount'
            ? { discount: -1, _id: 1 }
            : { _id: -1 };
    const requested = Number(get('page'));
    const page = Number.isSafeInteger(requested) && requested > 0 ? Math.min(requested, 100000) : 1;
    const result = await products
      .aggregate([
        { $match: match },
        {
          $addFields: {
            effectivePrice: {
              $divide: [
                { $round: [{ $multiply: ['$price', { $subtract: [100, '$discount'] }] }, 0] },
                100,
              ],
            },
          },
        },
        ...(Object.keys(price).length ? [{ $match: { effectivePrice: price } }] : []),
        {
          $facet: {
            rows: [{ $sort: sort }, { $skip: (page - 1) * 12 }, { $limit: 12 }],
            count: [{ $count: 'total' }],
          },
        },
      ])
      .next();
    const [categories, stores, priceBounds] = await Promise.all([
      products.distinct('category'),
      products.distinct('storeName'),
      products
        .aggregate<{ maxPrice: number }>([
          {
            $group: {
              _id: null,
              maxPrice: {
                $max: {
                  $divide: [
                    { $round: [{ $multiply: ['$price', { $subtract: [100, '$discount'] }] }, 0] },
                    100,
                  ],
                },
              },
            },
          },
        ])
        .next(),
    ]);
    res.json({
      data: {
        rows: result?.rows ?? [],
        total: result?.count?.[0]?.total ?? 0,
        categories: categories.sort(),
        stores: stores.sort(),
        maxPrice: priceBounds?.maxPrice ?? 0,
      },
    });
  });
  router.get('/products', async (req, res) => {
    const category = typeof req.query.category === 'string' ? req.query.category : '';
    const cursor = products.find(category ? { category } : {}).sort({ _id: 1 });
    res.json({ data: await (category ? cursor : cursor.limit(8)).toArray() });
  });
  router.get(
    '/products/:id',
    requireRole(auth, 'customer', 'manager', 'admin'),
    async (req, res) => {
      const product = await products.findOne({ _id: req.params.id });
      if (!product) {
        res.status(404).json({ error: { message: 'Product not found.' } });
        return;
      }
      res.json({ data: product });
    },
  );
  router.get('/cart', requireRole(auth, 'customer'), async (_req, res) => {
    const userId: string = res.locals.user.id;
    const rows = await cart.find({ userId }).toArray();
    const items = await Promise.all(
      rows.map(async (row) => ({
        ...row,
        product: await products.findOne({ _id: row.productId }),
      })),
    );
    res.json({ data: items.filter((item) => item.product !== null) });
  });
  router.post('/cart', requireRole(auth, 'customer'), async (req, res) => {
    const productId: unknown = req.body?.productId;
    const quantity: unknown = req.body?.quantity ?? 1;
    if (typeof quantity !== 'number' || !Number.isSafeInteger(quantity) || quantity < 1) {
      res.status(400).json({ error: { message: 'Invalid quantity.' } });
      return;
    }
    if (typeof productId !== 'string' || !productId || productId.length > 128) {
      res.status(400).json({ error: { message: 'Invalid product.' } });
      return;
    }
    const product = await products.findOne({ _id: productId });
    if (!product || product.stock < quantity) {
      res.status(409).json({ error: { message: 'Product unavailable.' } });
      return;
    }
    const userId: string = res.locals.user.id;
    const _id = JSON.stringify([userId, productId]);
    await cart.updateOne(
      { _id },
      { $setOnInsert: { userId, productId, quantity: 0 } },
      { upsert: true },
    );
    const result = await cart.updateOne(
      { _id, quantity: { $lte: product.stock - quantity } },
      { $inc: { quantity } },
    );
    if (!result.modifiedCount) {
      res.status(409).json({ error: { message: 'Available stock limit reached.' } });
      return;
    }
    res.json({ data: { productId } });
  });
  router.patch('/cart', requireRole(auth, 'customer'), async (req, res) => {
    const { productId, quantity } = req.body ?? {};
    if (
      typeof productId !== 'string' ||
      !productId ||
      productId.length > 128 ||
      typeof quantity !== 'number' ||
      !Number.isSafeInteger(quantity) ||
      quantity < 1
    ) {
      res.status(400).json({ error: { message: 'Invalid product or quantity.' } });
      return;
    }
    const userId: string = res.locals.user.id;
    const product = await products.findOne({ _id: productId });
    const row = await cart.findOne({ userId, productId });
    if (!row || !product) {
      res.status(404).json({ error: { message: 'Cart item not found.' } });
      return;
    }
    if (quantity > product.stock && quantity >= row.quantity) {
      res.status(409).json({ error: { message: 'Available stock limit reached.' } });
      return;
    }
    const result = await cart.updateOne(
      { _id: row._id, userId, quantity: row.quantity },
      { $set: { quantity } },
    );
    if (!result.matchedCount) {
      res.status(409).json({ error: { message: 'Cart changed. Refresh and try again.' } });
      return;
    }
    res.json({ data: { productId, quantity } });
  });
  router.delete('/cart', requireRole(auth, 'customer'), async (req, res) => {
    const productId = req.body?.productId;
    if (typeof productId !== 'string' || !productId || productId.length > 128) {
      res.status(400).json({ error: { message: 'Invalid product.' } });
      return;
    }
    const userId: string = res.locals.user.id;
    await cart.deleteOne({ userId, productId });
    res.json({ data: { productId } });
  });
  return router;
}

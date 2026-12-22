import { Router } from 'express';
import type { Db } from 'mongodb';
import type { Auth } from '../auth.ts';
import { requireRole } from '../middleware/access.ts';

type Product = {
  _id: string;
  name: string;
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
  router.get('/products', async (req, res) => {
    const category = typeof req.query.category === 'string' ? req.query.category : '';
    const cursor = products.find(category ? { category } : {}).sort({ _id: 1 });
    res.json({ data: await (category ? cursor : cursor.limit(8)).toArray() });
  });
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
    if (typeof productId !== 'string' || !productId || productId.length > 128) {
      res.status(400).json({ error: { message: 'Invalid product.' } });
      return;
    }
    const product = await products.findOne({ _id: productId });
    if (!product || product.stock < 1) {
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
      { _id, quantity: { $lt: product.stock } },
      { $inc: { quantity: 1 } },
    );
    if (!result.modifiedCount) {
      res.status(409).json({ error: { message: 'Available stock limit reached.' } });
      return;
    }
    res.json({ data: { productId } });
  });
  return router;
}

import { accessCookie, accessLifetime, issueAccessToken } from './access-token.ts';
import { fromNodeHeaders } from 'better-auth/node';
import { aiRoutes } from './routes/ai.ts';
import { managerOrders } from './routes/manager-orders.ts';
import { checkoutRoutes } from './routes/checkout.ts';
import express from 'express';
import { managerProducts } from './routes/manager-products.ts';
import { uploadProductImage } from './routes/product-images.ts';
import { ObjectId, type Db, type MongoClient } from 'mongodb';
import { adminUsers } from './routes/admin-users.ts';
import { catalogue } from './routes/catalogue.ts';
import { toNodeHandler } from 'better-auth/node';
import type { Auth } from './auth.ts';
import { requireRole } from './middleware/access.ts';
import { randomUUID } from 'node:crypto';
import { handleError, notFound } from './middleware/errors.ts';
import { health } from './routes/health.ts';

export function createApp(auth?: Auth, db?: Db, client?: MongoClient) {
  const app = express();
  app.disable('x-powered-by');
  app.use((_req, res, next) => {
    res.set('X-Request-Id', randomUUID());
    res.set('Cache-Control', 'no-store');
    res.set('X-Content-Type-Options', 'nosniff');
    next();
  });
  // Better Auth must read its own request body before Express JSON parsing.
  if (auth) {
    app.all('/api/auth/{*path}', toNodeHandler(auth));
    // Exchange a valid Better Auth session for a short-lived API JWT.
    app.get('/api/access-token', async (req, res) => {
      const session = await auth.api.getSession({
        headers: fromNodeHeaders(req.headers),
        query: { disableCookieCache: true },
      });
      const secret = auth.options.secret;
      if (!session || session.user.blocked === true || typeof secret !== 'string') {
        res.status(401).json({ error: { message: 'Sign in first.' } });
        return;
      }
      const token = await issueAccessToken(secret, session.user.id, session.session.id);
      res.cookie(accessCookie, token, {
        httpOnly: true,
        secure: auth.options.advanced?.useSecureCookies === true,
        sameSite: 'lax',
        path: '/',
        maxAge: accessLifetime * 1000,
      });
      res.json({ token });
    });
    app.get(
      '/api/account/access',
      requireRole(auth, 'customer', 'manager', 'admin'),
      (_req, res) => {
        const { id, role, active, storeId } = res.locals.user;
        res.json({ data: { id, role, active, storeId } });
      },
    );
  } else {
    app.all(['/api/auth/{*path}', '/api/account/access'], (_req, res) => {
      res.status(503).json({
        error: { code: 'AUTH_UNCONFIGURED', message: 'Authentication is not configured.' },
      });
    });
  }
  if (auth) {
    app.post(
      '/api/manager/images',
      requireRole(auth, 'manager'),
      express.json({ limit: '4100kb' }),
      uploadProductImage,
    );
  }
  app.use(express.json({ limit: '100kb' }));
  if (auth && db) {
    app.use('/api/admin/users', adminUsers(auth, db));
    const managers = db.collection<{
      _id: ObjectId | string;
      role: string;
      name: string;
      email: string;
      active?: boolean;
      storeId?: string;
      updatedAt?: Date;
    }>('user');
    app.get('/api/admin/managers', requireRole(auth, 'admin'), async (_req, res) => {
      const rows = await managers
        .find({ role: 'manager' }, { projection: { name: 1, email: 1, active: 1, storeId: 1 } })
        .sort({ name: 1 })
        .toArray();
      res.json({
        data: rows.map((row) => ({
          id: String(row._id),
          name: row.name,
          email: row.email,
          active: row.active === true,
        })),
      });
    });
    app.patch('/api/admin/managers/:id', requireRole(auth, 'admin'), async (req, res) => {
      const id = req.params.id;
      const active: unknown = req.body?.active;
      if (typeof id !== 'string' || !id || id.length > 128 || typeof active !== 'boolean') {
        res.status(400).json({ error: { message: 'Invalid manager or status.' } });
        return;
      }
      const ids: (string | ObjectId)[] = [id];
      if (ObjectId.isValid(id)) ids.push(new ObjectId(id));
      const row = await managers.findOneAndUpdate(
        { _id: { $in: ids }, role: 'manager', blocked: { $ne: true } },
        [
          {
            $set: {
              active,
              updatedAt: new Date(),
              ...(active ? { storeId: { $ifNull: ['$storeId', { $toString: '$_id' }] } } : {}),
            },
          },
        ],
        { returnDocument: 'after' },
      );
      if (!row) {
        res.status(404).json({ error: { message: 'Manager not found.' } });
        return;
      }
      res.json({ data: { id: String(row._id), active: row.active === true } });
    });
    app.get('/api/admin/stats/customers', requireRole(auth, 'admin'), async (_req, res) => {
      const [result] = await db
        .collection('user')
        .aggregate<{ total: number }>([{ $match: { role: 'customer' } }, { $count: 'total' }])
        .toArray();
      res.json({ data: { total: result?.total ?? 0 } });
    });
    app.get('/api/admin/transactions', requireRole(auth, 'admin'), async (req, res) => {
      const status = req.query.status ?? 'all';
      if (status !== 'all' && status !== 'paid' && status !== 'unpaid') {
        res.status(400).json({ error: { message: 'Invalid payment status.' } });
        return;
      }
      const rows = await db
        .collection('transactions')
        .aggregate([
          { $match: status === 'all' ? {} : { status } },
          { $sort: { createdAt: -1, _id: -1 } },
          {
            $lookup: {
              from: 'user',
              let: { customer: { $toString: '$customerId' } },
              pipeline: [
                { $match: { $expr: { $eq: [{ $toString: '$_id' }, '$$customer'] } } },
                { $project: { name: 1 } },
              ],
              as: 'customer',
            },
          },
          {
            $project: {
              _id: 0,
              id: { $toString: '$_id' },
              transactionId: { $ifNull: ['$transactionId', { $toString: '$_id' }] },
              orderNumber: { $ifNull: ['$orderNumber', '$orderId'] },
              customerName: { $ifNull: ['$customerName', { $arrayElemAt: ['$customer.name', 0] }] },
              amount: 1,
              status: 1,
            },
          },
        ])
        .toArray();
      res.json({ data: rows });
    });
    app.get('/api/admin/overview', requireRole(auth, 'admin'), async (_req, res) => {
      const [users, products, stores, orders, payments] = await Promise.all([
        db
          .collection('user')
          .aggregate<{ _id: string; total: number }>([
            { $match: { role: { $in: ['customer', 'manager'] } } },
            { $group: { _id: '$role', total: { $sum: 1 } } },
          ])
          .toArray(),
        db
          .collection('products')
          .aggregate<{ total: number }>([{ $count: 'total' }])
          .toArray(),
        db
          .collection('user')
          .aggregate<{ total: number }>([
            { $match: { role: 'manager', storeId: { $type: 'string', $ne: '' } } },
            { $project: { _id: 0, storeId: 1 } },
            {
              $unionWith: {
                coll: 'products',
                pipeline: [
                  { $match: { storeId: { $type: 'string', $ne: '' } } },
                  { $project: { _id: 0, storeId: 1 } },
                ],
              },
            },
            { $group: { _id: '$storeId' } },
            { $count: 'total' },
          ])
          .toArray(),
        db
          .collection('orders')
          .aggregate<{ _id: string; total: number }>([
            { $group: { _id: '$status', total: { $sum: 1 } } },
          ])
          .toArray(),
        db
          .collection('transactions')
          .aggregate<{ total: number }>([
            { $match: { status: 'paid' } },
            { $group: { _id: null, total: { $sum: '$amount' } } },
          ])
          .toArray(),
      ]);
      res.json({
        data: {
          customers: users.find((row) => row._id === 'customer')?.total ?? 0,
          managers: users.find((row) => row._id === 'manager')?.total ?? 0,
          stores: stores[0]?.total ?? 0,
          products: products[0]?.total ?? 0,
          orders: orders.reduce((sum, row) => sum + row.total, 0),
          pending: orders.find((row) => row._id === 'pending')?.total ?? 0,
          statusCounts: orders.map((row) => ({ status: row._id, count: row.total })),
          delivered: orders.find((row) => row._id === 'delivered')?.total ?? 0,
          revenue: payments[0]?.total ?? 0,
        },
      });
    });
    app.get('/api/manager/overview', requireRole(auth, 'manager'), async (_req, res) => {
      const storeId: string = res.locals.user.storeId;
      const [inventory, orders, statusCounts] = await Promise.all([
        db
          .collection('products')
          .aggregate<{ total: number; available: number; low: number; out: number }>([
            { $match: { storeId } },
            {
              $group: {
                _id: null,
                total: { $sum: 1 },
                available: { $sum: { $cond: [{ $gt: ['$stock', 0] }, 1, 0] } },
                low: {
                  $sum: {
                    $cond: [{ $and: [{ $gt: ['$stock', 0] }, { $lte: ['$stock', 5] }] }, 1, 0],
                  },
                },
                out: { $sum: { $cond: [{ $lte: ['$stock', 0] }, 1, 0] } },
              },
            },
          ])
          .toArray(),
        db
          .collection('orders')
          .aggregate<{ total: number; pending: number; completed: number; sales: number }>([
            { $match: { storeId } },
            {
              $group: {
                _id: null,
                total: { $sum: 1 },
                pending: { $sum: { $cond: [{ $eq: ['$status', 'pending'] }, 1, 0] } },
                completed: { $sum: { $cond: [{ $eq: ['$status', 'delivered'] }, 1, 0] } },
                sales: {
                  $sum: { $cond: [{ $eq: ['$paymentStatus', 'paid'] }, '$totalAmount', 0] },
                },
              },
            },
          ])
          .toArray(),
        db
          .collection('orders')
          .aggregate<{ _id: string; total: number }>([
            { $match: { storeId } },
            { $group: { _id: '$status', total: { $sum: 1 } } },
          ])
          .toArray(),
      ]);
      res.json({
        data: {
          statusCounts: statusCounts.map((row) => ({ status: row._id, count: row.total })),
          products: inventory[0]?.total ?? 0,
          available: inventory[0]?.available ?? 0,
          low: inventory[0]?.low ?? 0,
          out: inventory[0]?.out ?? 0,
          orders: statusCounts.reduce((sum, row) => sum + row.total, 0),
          pending: statusCounts.find((row) => row._id === 'pending')?.total ?? 0,
          delivered: statusCounts.find((row) => row._id === 'delivered')?.total ?? 0,
          revenue: orders[0]?.sales ?? 0,
        },
      });
    });
    app.get('/api/customer/overview', requireRole(auth, 'customer'), async (_req, res) => {
      const customerId: string = res.locals.user.id;
      const orders = db.collection('orders');
      const [counts, recent] = await Promise.all([
        orders
          .aggregate<{ _id: string; total: number }>([
            { $match: { customerId } },
            { $group: { _id: '$status', total: { $sum: 1 } } },
          ])
          .toArray(),
        orders
          .aggregate([
            { $match: { customerId } },
            { $sort: { createdAt: -1, _id: -1 } },
            { $limit: 5 },
            {
              $project: {
                _id: 0,
                id: { $toString: '$_id' },
                orderNumber: 1,
                totalAmount: 1,
                status: 1,
              },
            },
          ])
          .toArray(),
      ]);
      const total = counts.reduce((sum, row) => sum + row.total, 0);
      const completed = counts.find((row) => row._id === 'delivered')?.total ?? 0;
      const cancelled = counts.find((row) => row._id === 'cancelled')?.total ?? 0;
      res.json({
        data: {
          total,
          completed,
          cancelled,
          pending: counts.find((row) => row._id === 'pending')?.total ?? 0,
          statusCounts: counts.map((row) => ({ status: row._id, count: row.total })),
          recent,
        },
      });
    });
    if (client) app.use('/api', checkoutRoutes(auth, db, client));
    if (client) app.use('/api/manager/orders', managerOrders(auth, db, client));
    app.use('/api/manager/products', managerProducts(auth, db));
    app.use('/api/ai', aiRoutes(auth, db));
    app.use('/api', catalogue(auth, db));
  }
  app.use('/health', health);
  app.use(notFound);
  app.use(handleError);
  return app;
}

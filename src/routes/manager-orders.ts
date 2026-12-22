import { Router } from 'express';
import { ObjectId, type Db } from 'mongodb';
import type { Auth } from '../auth.ts';
import { requireRole } from '../middleware/access.ts';

const next: Record<string, string[]> = {
  pending: ['confirmed', 'processing', 'cancelled'],
  confirmed: ['processing', 'cancelled'],
  processing: ['ready_for_delivery', 'cancelled'],
  ready_for_delivery: ['out_for_delivery', 'cancelled'],
  out_for_delivery: ['delivered'],
};
type Order = {
  _id: string | ObjectId;
  storeId: string;
  customerId: string;
  customerName?: string;
  orderNumber: string;
  createdAt: Date;
  totalAmount: number;
  paymentStatus: string;
  status: string;
  updatedAt?: Date;
};
export function managerOrders(auth: Auth, db: Db) {
  const router = Router();
  const orders = db.collection<Order>('orders');
  router.use(requireRole(auth, 'manager'));
  router.get('/', async (_req, res) => {
    const data = await orders
      .aggregate([
        { $match: { storeId: res.locals.user.storeId } },
        { $sort: { createdAt: -1, _id: -1 } },
        {
          $lookup: {
            from: 'user',
            let: { customer: '$customerId' },
            pipeline: [
              { $match: { $expr: { $eq: [{ $toString: '$_id' }, { $toString: '$$customer' }] } } },
              { $project: { name: 1 } },
            ],
            as: 'customer',
          },
        },
        {
          $project: {
            _id: 0,
            id: { $toString: '$_id' },
            orderNumber: 1,
            customerName: {
              $ifNull: ['$customerName', { $ifNull: [{ $first: '$customer.name' }, 'Customer'] }],
            },
            createdAt: 1,
            totalAmount: 1,
            paymentStatus: 1,
            status: 1,
          },
        },
      ])
      .toArray();
    res.json({ data });
  });
  router.patch('/:id', async (req, res) => {
    const id = req.params.id;
    const status: unknown = req.body?.status;
    const previous: unknown = req.body?.previous;
    if (
      typeof status !== 'string' ||
      typeof previous !== 'string' ||
      !Object.hasOwn(next, previous) ||
      !next[previous]?.includes(status)
    ) {
      res.status(400).json({ error: { message: 'Invalid order status transition.' } });
      return;
    }
    const filter = {
      _id: { $in: ObjectId.isValid(id) ? [id, new ObjectId(id)] : [id] },
      storeId: res.locals.user.storeId,
    };
    const result = await orders.updateOne(
      {
        ...filter,
        status: previous,
        ...(status === 'cancelled' ? { paymentStatus: 'unpaid' } : {}),
      },
      { $set: { status, updatedAt: new Date() } },
    );
    if (!result.matchedCount) {
      const exists = await orders.findOne(filter, { projection: { _id: 1 } });
      res
        .status(exists ? 409 : 404)
        .json({
          error: {
            message: exists
              ? 'Order changed or cannot be cancelled. Refresh and try again.'
              : 'Order not found.',
          },
        });
      return;
    }
    res.json({ data: { status } });
  });
  return router;
}

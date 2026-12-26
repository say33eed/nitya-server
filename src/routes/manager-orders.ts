import { Router } from 'express';
import { ObjectId, type Db, type MongoClient } from 'mongodb';
import type { Auth } from '../auth.ts';
import { enqueueOrderEmail } from '../order-email.ts';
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
  statusHistory?: { status: string; at: Date }[];
  paymentMethod: string;
  items: { product: { _id: string }; quantity: number }[];
};
export function managerOrders(auth: Auth, db: Db, client: MongoClient) {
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
            paymentMethod: 1,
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
    const result = await client.withSession((session) =>
      session.withTransaction(async () => {
        const order = await orders.findOne(filter, { session });
        if (!order) return 404;
        if (order.status !== previous) return 409;
        const unpaidCod = order.paymentMethod === 'cod' && order.paymentStatus === 'unpaid';
        if (status === 'cancelled' && !unpaidCod) return 409;
        if (status === 'delivered' && order.paymentStatus !== 'paid' && !unpaidCod) return 409;
        const now = new Date();
        const collect = status === 'delivered' && unpaidCod;
        const changed = await orders.updateOne(
          { ...filter, status: previous, paymentStatus: order.paymentStatus },
          {
            $set: { status, updatedAt: now, ...(collect ? { paymentStatus: 'paid' } : {}) },
            $push: { statusHistory: { status, at: now } },
          },
          { session },
        );
        if (!changed.modifiedCount) return 409;
        if (status === 'cancelled') {
          for (const line of order.items) {
            await db
              .collection<{ _id: string; storeId: string; stock: number }>('products')
              .updateOne(
                { _id: line.product._id, storeId: order.storeId },
                { $inc: { stock: line.quantity } },
                { session },
              );
          }
        }
        if (collect) {
          const payment = await db
            .collection<{ _id: string | ObjectId; status: string; paidAt?: Date }>('transactions')
            .updateOne(
              { _id: order._id, status: 'unpaid' },
              { $set: { status: 'paid', paidAt: now } },
              { session },
            );
          if (!payment.modifiedCount)
            throw new Error('COD transaction record missing or already paid.');
        }
        await enqueueOrderEmail(db, session, {
          orderId: String(order._id),
          customerId: order.customerId,
          orderNumber: order.orderNumber,
          totalAmount: order.totalAmount,
          paymentStatus: collect ? 'paid' : order.paymentStatus,
          status,
        });
        return 200;
      }),
    );
    if (result !== 200) {
      res.status(result === 404 ? 404 : 409).json({
        error: {
          message:
            result === 404
              ? 'Order not found.'
              : 'Order changed or transition is not allowed. Refresh and try again.',
        },
      });
      return;
    }
    res.json({ data: { status } });
  });
  return router;
}

import { Router, urlencoded } from 'express';
import { randomUUID } from 'node:crypto';
import type { Db, MongoClient, ClientSession } from 'mongodb';
import type { Auth } from '../auth.ts';
import { enqueueOrderEmail } from '../order-email.ts';
import { renderInvoice } from '../invoice.ts';
import { requireRole } from '../middleware/access.ts';
import { validGatewayPayment, type GatewayRecord } from '../payment-validation.ts';

type Product = {
  _id: string;
  name: string;
  storeId: string;
  storeName: string;
  price: number;
  discount: number;
  stock: number;
  unit: string;
  image: string;
};
type Cart = { _id: string; userId: string; productId: string; quantity: number };
type Line = { product: Product; quantity: number; cents: number; cartId: string };
type Checkout = {
  _id: string;
  customerId: string;
  customerName: string;
  phone: string;
  address: string;
  lines: Line[];
  cents: number;
  method: 'cod' | 'online';
  state: 'reserved' | 'paid' | 'placed' | 'failed' | 'cancelled';
  token: string;
  createdAt: Date;
  gatewayUrl?: string;
  gatewaySession?: string;
  expiresAt?: Date;
  nextCheckAt?: Date;
};
const reservationMs = 30 * 60 * 1000;
const gateway = 'https://sandbox.sslcommerz.com';
export function checkoutRoutes(auth: Auth, db: Db, client: MongoClient) {
  const router = Router();
  const checkouts = db.collection<Checkout>('checkouts');
  const products = db.collection<Product>('products');
  const cart = db.collection<Cart>('cart');
  const origin = () => new URL(process.env.BETTER_AUTH_URL || 'http://localhost:3000').origin;
  const credentials = () => ({
    store_id: process.env.SSLCOMMERZ_STORE_ID || '',
    store_passwd: process.env.SSLCOMMERZ_STORE_PASSWORD || '',
  });
  async function finish(row: Checkout, state: Checkout['state'], session: ClientSession) {
    const result = await checkouts.updateOne(
      { _id: row._id, state: 'reserved' },
      { $set: { state } },
      { session },
    );
    if (!result.modifiedCount) return;
    if (state === 'failed' || state === 'cancelled') {
      for (const line of row.lines)
        await products.updateOne(
          { _id: line.product._id },
          { $inc: { stock: line.quantity } },
          { session },
        );
      return;
    }
    const groups = new Map<string, Line[]>();
    for (const line of row.lines)
      groups.set(line.product.storeId, [...(groups.get(line.product.storeId) || []), line]);
    let i = 0;
    for (const [storeId, lines] of groups) {
      const orderNumber = `NTY-${row._id.slice(0, 12)}-${++i}`;
      const totalAmount = lines.reduce((sum, line) => sum + line.cents * line.quantity, 0) / 100;
      const paymentStatus = state === 'paid' ? 'paid' : 'unpaid';
      const orderId = `${row._id}-${i}`;
      const createdAt = new Date();
      await db.collection<{ _id: string; [key: string]: unknown }>('orders').insertOne(
        {
          _id: orderId,
          ...{
            orderNumber,
            storeId,
            storeName: lines[0]!.product.storeName,
            customerId: row.customerId,
            customerName: row.customerName,
            phone: row.phone,
            address: row.address,
            items: lines,
            totalAmount,
            paymentStatus,
            status: 'pending',
            createdAt,
            statusHistory: [{ status: 'pending', at: createdAt }],
            paymentMethod: row.method,
          },
        },
        { session },
      );
      await enqueueOrderEmail(db, session, {
        orderId,
        customerId: row.customerId,
        orderNumber,
        totalAmount,
        paymentStatus,
        status: 'pending',
      });
      await db.collection<{ _id: string; [key: string]: unknown }>('transactions').insertOne(
        {
          _id: orderId,
          ...{
            transactionId: row._id,
            orderNumber,
            customerId: row.customerId,
            customerName: row.customerName,
            amount: totalAmount,
            status: paymentStatus,
            createdAt: new Date(),
          },
        },
        { session },
      );
    }
    for (const line of row.lines) {
      await cart.updateOne(
        { _id: line.cartId, userId: row.customerId, quantity: { $gte: line.quantity } },
        { $inc: { quantity: -line.quantity } },
        { session },
      );
      await cart.deleteOne(
        { _id: line.cartId, userId: row.customerId, quantity: { $lte: 0 } },
        { session },
      );
    }
  }
  async function settle(row: Checkout, state: Checkout['state']) {
    await client.withSession((session) =>
      session.withTransaction(() => finish(row, state, session)),
    );
  }
  async function validate(row: Checkout, valId: string) {
    const query = new URLSearchParams({ ...credentials(), val_id: valId, format: 'json' });
    const response = await fetch(`${gateway}/validator/api/validationserverAPI.php?${query}`, {
      signal: AbortSignal.timeout(20000),
    });
    const data = (await response.json()) as GatewayRecord;
    return response.ok && validGatewayPayment(data, row._id, row.cents);
  }
  async function reconcile(row: Checkout) {
    if (row.state !== 'reserved' || row.method !== 'online') return;
    const query = new URLSearchParams({
      ...credentials(),
      tran_id: row._id,
      format: 'json',
      v: '1',
    });
    const response = await fetch(
      `${gateway}/validator/api/merchantTransIDvalidationAPI.php?${query}`,
      { signal: AbortSignal.timeout(15000) },
    );
    const data = (await response.json()) as { APIConnect?: string; element?: GatewayRecord[] };
    if (
      !response.ok ||
      data.APIConnect !== 'DONE' ||
      !Array.isArray(data.element) ||
      !data.element.length
    )
      return;
    const records = data.element;
    if (records.some((record) => record.tran_id !== row._id)) return;
    const paid = records.filter((record) => ['VALID', 'VALIDATED'].includes(record.status || ''));
    if (paid.length) {
      for (const record of paid) {
        if (record.val_id && (await validate(row, record.val_id))) {
          await settle(row, 'paid');
          return;
        }
      }
      return;
    }
    // A local deadline only triggers reconciliation; it cannot invalidate a gateway session.
    if (records.every((record) => ['EXPIRED', 'CANCELLED'].includes(record.status || ''))) {
      await settle(row, 'cancelled');
    } else if (records.every((record) => record.status === 'FAILED') && row.gatewaySession) {
      const sessionQuery = new URLSearchParams({
        ...credentials(),
        sessionkey: row.gatewaySession,
        format: 'json',
        v: '1',
      });
      const sessionResponse = await fetch(
        `${gateway}/validator/api/merchantTransIDvalidationAPI.php?${sessionQuery}`,
        { signal: AbortSignal.timeout(15000) },
      );
      const sessionData = (await sessionResponse.json()) as GatewayRecord & { APIConnect?: string };
      if (
        sessionResponse.ok &&
        sessionData.APIConnect === 'DONE' &&
        sessionData.tran_id === row._id &&
        ['FAILED', 'EXPIRED', 'CANCELLED'].includes(sessionData.status || '')
      )
        await settle(row, 'failed');
    }
  }
  let sweeping = false;
  async function sweep() {
    if (sweeping || Object.values(credentials()).some((value) => !value)) return;
    sweeping = true;
    try {
      const now = new Date();
      const rows = await checkouts
        .find({
          state: 'reserved',
          method: 'online',
          $and: [
            {
              $or: [
                { expiresAt: { $lte: now } },
                {
                  expiresAt: { $exists: false },
                  createdAt: { $lte: new Date(now.getTime() - reservationMs) },
                },
              ],
            },
            { $or: [{ nextCheckAt: { $exists: false } }, { nextCheckAt: { $lte: now } }] },
          ],
        })
        .sort({ nextCheckAt: 1, createdAt: 1 })
        .limit(5)
        .toArray();
      for (const row of rows) {
        const claimed = await checkouts.updateOne(
          {
            _id: row._id,
            state: 'reserved',
            $or: [{ nextCheckAt: { $exists: false } }, { nextCheckAt: { $lte: now } }],
          },
          { $set: { nextCheckAt: new Date(Date.now() + 5 * 60 * 1000) } },
        );
        if (!claimed.modifiedCount) continue;
        try {
          await reconcile(row);
        } catch {
          console.warn('Checkout reconciliation deferred');
        }
      }
    } catch {
      console.warn('Checkout reconciliation scan deferred');
    } finally {
      sweeping = false;
    }
  }
  const timer = setInterval(() => {
    void sweep();
  }, 60_000);
  timer.unref();
  router.use((_req, _res, next) => {
    void sweep();
    next();
  });
  const orders = db.collection<{
    _id: string;
    customerId: string;
    storeId: string;
    storeName: string;
    orderNumber: string;
    createdAt: Date;
    totalAmount: number;
    paymentStatus: string;
    paymentMethod: string;
    status: string;
    items: Line[];
    customerName: string;
    phone: string;
    address: string;
    updatedAt?: Date;
    statusHistory?: { status: string; at: Date }[];
  }>('orders');
  router.get('/customer/orders', requireRole(auth, 'customer'), async (_req, res) => {
    const data = await orders
      .aggregate([
        { $match: { customerId: res.locals.user.id } },
        { $sort: { createdAt: -1, _id: -1 } },
        {
          $project: {
            _id: 0,
            id: '$_id',
            orderNumber: 1,
            storeName: 1,
            createdAt: 1,
            totalAmount: 1,
            paymentStatus: 1,
            status: 1,
            paymentMethod: 1,
            statusHistory: 1,
            updatedAt: 1,
          },
        },
      ])
      .toArray();
    res.json({ data });
  });
  router.get('/customer/orders/:id/invoice', requireRole(auth, 'customer'), async (req, res) => {
    const order = await orders.findOne({ _id: req.params.id, customerId: res.locals.user.id });
    if (!order) {
      res.status(404).json({ error: { message: 'Order not found.' } });
      return;
    }
    const pdf = await renderInvoice(order);
    const filename = `nitya-${order.orderNumber.replace(/[^a-zA-Z0-9-]/g, '-')}.pdf`;
    res.set('Cache-Control', 'private, no-store');
    res.attachment(filename).type('application/pdf').send(pdf);
  });
  router.patch('/customer/orders/:id/cancel', requireRole(auth, 'customer'), async (req, res) => {
    const filter = { _id: req.params.id, customerId: res.locals.user.id };
    const result = await client.withSession((session) =>
      session.withTransaction(async () => {
        const order = await orders.findOne(filter, { session });
        if (!order) return 404;
        if (
          order.status !== 'pending' ||
          order.paymentStatus !== 'unpaid' ||
          order.paymentMethod !== 'cod'
        )
          return 409;
        const now = new Date();
        const changed = await orders.updateOne(
          { ...filter, status: 'pending', paymentStatus: 'unpaid', paymentMethod: 'cod' },
          {
            $set: { status: 'cancelled', updatedAt: now },
            $push: { statusHistory: { status: 'cancelled', at: now } },
          },
          { session },
        );
        if (!changed.modifiedCount) return 409;
        for (const line of order.items) {
          await products.updateOne(
            { _id: line.product._id, storeId: order.storeId },
            { $inc: { stock: line.quantity } },
            { session },
          );
        }
        await enqueueOrderEmail(db, session, {
          orderId: order._id,
          customerId: order.customerId,
          orderNumber: order.orderNumber,
          totalAmount: order.totalAmount,
          paymentStatus: order.paymentStatus,
          status: 'cancelled',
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
              : 'Only pending, unpaid Cash on Delivery orders can be cancelled.',
        },
      });
      return;
    }
    res.json({ data: { status: 'cancelled' } });
  });
  const deliveryProfiles = db.collection<{
    _id: string;
    name: string;
    phone: string;
    address: string;
  }>('delivery_profiles');
  router.get('/checkout/delivery', requireRole(auth, 'customer'), async (_req, res) => {
    const saved = await deliveryProfiles.findOne({ _id: res.locals.user.id });
    res.set('Cache-Control', 'private, no-store').json({
      data: saved ? { name: saved.name, phone: saved.phone, address: saved.address } : null,
    });
  });
  router.post('/checkout/delivery', requireRole(auth, 'customer'), async (req, res) => {
    const { name, phone, address } = req.body ?? {};
    if (
      typeof name !== 'string' ||
      !name.trim() ||
      name.length > 120 ||
      typeof phone !== 'string' ||
      !/^\+?[0-9\s-]{7,20}$/.test(phone) ||
      typeof address !== 'string' ||
      address.trim().length < 5 ||
      address.length > 500
    ) {
      res.status(400).json({ error: { message: 'Enter valid delivery information.' } });
      return;
    }
    const data = { name: name.trim(), phone: phone.trim(), address: address.trim() };
    await deliveryProfiles.updateOne({ _id: res.locals.user.id }, { $set: data }, { upsert: true });
    res.set('Cache-Control', 'private, no-store').json({ data });
  });
  router.post('/checkout', requireRole(auth, 'customer'), async (req, res) => {
    const { name, phone, address, method, key } = req.body ?? {};
    if (
      typeof name !== 'string' ||
      !name.trim() ||
      name.length > 120 ||
      typeof phone !== 'string' ||
      !/^\+?[0-9\s-]{7,20}$/.test(phone) ||
      typeof address !== 'string' ||
      address.trim().length < 5 ||
      address.length > 500 ||
      !['cod', 'online'].includes(method) ||
      typeof key !== 'string' ||
      !/^[a-f0-9-]{36}$/.test(key)
    ) {
      res.status(400).json({ error: { message: 'Enter valid delivery information.' } });
      return;
    }
    const customerId: string = res.locals.user.id;
    const existing = await checkouts.findOne({ _id: key, customerId });
    if (existing) {
      res.json({
        data: {
          state: existing.state,
          url:
            existing.state === 'reserved' &&
            (existing.expiresAt?.getTime() ?? existing.createdAt.getTime() + reservationMs) >
              Date.now()
              ? existing.gatewayUrl
              : undefined,
        },
      });
      return;
    }
    if (method === 'online' && Object.values(credentials()).some((v) => !v)) {
      res.status(503).json({ error: { message: 'Online payment is not configured.' } });
      return;
    }
    let row: Checkout | undefined;
    try {
      await client.withSession((session) =>
        session.withTransaction(async () => {
          const rows = await cart.find({ userId: customerId }, { session }).toArray();
          if (!rows.length) throw new Error('Cart is empty.');
          const lines: Line[] = [];
          for (const item of rows) {
            const product = await products.findOne({ _id: item.productId }, { session });
            if (
              !product ||
              !Number.isSafeInteger(item.quantity) ||
              item.quantity < 1 ||
              product.stock < item.quantity
            )
              throw new Error('Some products are unavailable. Review your cart.');
            const cents = Math.round(product.price * (100 - product.discount));
            if (!Number.isSafeInteger(cents) || cents < 0)
              throw new Error('Invalid product price.');
            const changed = await products.updateOne(
              { _id: product._id, stock: { $gte: item.quantity } },
              { $inc: { stock: -item.quantity } },
              { session },
            );
            if (!changed.modifiedCount) throw new Error('Stock changed. Review your cart.');
            lines.push({ product, quantity: item.quantity, cents, cartId: item._id });
          }
          row = {
            _id: key,
            customerId,
            customerName: name.trim(),
            phone,
            address: address.trim(),
            method,
            lines,
            cents: lines.reduce((sum, line) => sum + line.cents * line.quantity, 0),
            state: 'reserved',
            token: randomUUID(),
            createdAt: new Date(),
            expiresAt: new Date(Date.now() + reservationMs),
          };
          if (row.cents <= 0) throw new Error('Order total must be positive.');
          await checkouts.insertOne(row, { session });
          if (method === 'cod') await finish(row, 'placed', session);
        }),
      );
    } catch {
      res
        .status(409)
        .json({ error: { message: 'Unable to reserve cart. Check stock and try again.' } });
      return;
    }
    if (!row) return;
    if (method === 'cod') {
      res.json({ data: { state: 'placed' } });
      return;
    }
    const reserved: Checkout = row;
    const callback = (kind: string) =>
      `${origin()}/api/payments/${kind}?id=${key}&token=${reserved.token}`;
    try {
      const body = new URLSearchParams({
        ...credentials(),
        total_amount: (reserved.cents / 100).toFixed(2),
        currency: 'BDT',
        tran_id: key,
        success_url: callback('success'),
        fail_url: callback('fail'),
        cancel_url: callback('cancel'),
        ipn_url: callback('ipn'),
        cus_name: name,
        cus_email: res.locals.user.email,
        cus_add1: address,
        cus_city: 'Dhaka',
        cus_country: 'Bangladesh',
        cus_phone: phone,
        shipping_method: 'NO',
        product_name: 'Grocery products',
        product_category: 'Grocery',
        product_profile: 'general',
      });
      const response = await fetch(`${gateway}/gwprocess/v4/api.php`, {
        method: 'POST',
        body,
        signal: AbortSignal.timeout(20000),
      });
      const data = (await response.json()) as {
        status?: string;
        GatewayPageURL?: string;
        sessionkey?: string;
      };
      if (
        !response.ok ||
        data.status !== 'SUCCESS' ||
        !data.GatewayPageURL ||
        new URL(data.GatewayPageURL).origin !== gateway
      )
        throw new Error('Gateway unavailable');
      await checkouts.updateOne(
        { _id: key, state: 'reserved' },
        {
          $set: {
            gatewayUrl: data.GatewayPageURL,
            ...(data.sessionkey ? { gatewaySession: data.sessionkey } : {}),
          },
        },
      );
      res.json({ data: { state: 'reserved', url: data.GatewayPageURL } });
    } catch {
      // A timeout does not prove the gateway failed to create a payable session.
      try {
        await reconcile(reserved);
      } catch {
        /* Retry through reconciliation. */
      }
      res.status(502).json({ error: { message: 'Unable to start sandbox payment. Try again.' } });
    }
  });
  router.get('/checkout/:id', requireRole(auth, 'customer'), async (req, res) => {
    const row = await checkouts.findOne({ _id: req.params.id, customerId: res.locals.user.id });
    if (!row) {
      res.status(404).json({ error: { message: 'Checkout not found.' } });
      return;
    }
    if (row.state === 'reserved') {
      try {
        await reconcile(row);
      } catch {
        /* Keep pending until gateway is reachable. */
      }
    }
    const current = await checkouts.findOne({ _id: row._id, customerId: row.customerId });
    res.json({ data: { state: current?.state ?? row.state } });
  });
  router.post(
    '/payments/:kind',
    urlencoded({ extended: false, limit: '32kb' }),
    async (req, res) => {
      const kind = req.params.kind;
      const id = req.query.id;
      const token = req.query.token;
      if (
        typeof id !== 'string' ||
        typeof token !== 'string' ||
        !['success', 'fail', 'cancel', 'ipn'].includes(kind)
      ) {
        res.sendStatus(400);
        return;
      }
      const row = await checkouts.findOne({ _id: id, token, method: 'online' });
      if (!row) {
        res.sendStatus(404);
        return;
      }
      if (row.state === 'reserved') {
        try {
          if ((kind === 'success' || kind === 'ipn') && typeof req.body?.val_id === 'string') {
            if (!(await validate(row, req.body.val_id))) {
              res.sendStatus(400);
              return;
            }
            await settle(row, 'paid');
          } else {
            await reconcile(row);
          }
        } catch {
          res.sendStatus(503);
          return;
        }
      }
      if (kind === 'ipn') {
        res.sendStatus(200);
        return;
      }
      res.redirect(303, `${origin()}/dashboard?view=checkout&receipt=${encodeURIComponent(id)}`);
    },
  );
  return router;
}

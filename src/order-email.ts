import { ObjectId, type Db, type ClientSession } from 'mongodb';
import { recoveryConfigured } from './recovery-email.ts';

type Event = {
  orderId: string;
  customerId: string;
  orderNumber: string;
  totalAmount: number;
  paymentStatus: string;
  status: string;
};
type Job = Event & {
  _id: string;
  state: 'pending' | 'sending' | 'sent' | 'failed' | 'uncertain' | 'skipped';
  createdAt: Date;
  claimedAt?: Date;
  finishedAt?: Date;
};
const queue = (db: Db) => db.collection<Job>('order_notifications');
export async function enqueueOrderEmail(db: Db, session: ClientSession, event: Event) {
  const _id = `${event.orderId}:${event.status}`;
  await queue(db).updateOne(
    { _id },
    { $setOnInsert: { ...event, state: 'pending', createdAt: new Date() } },
    { upsert: true, session },
  );
}
const escapeHtml = (value: string) =>
  value.replace(
    /[&<>"']/g,
    (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!,
  );
const titles: Record<string, string> = {
  pending: 'Order placed',
  confirmed: 'Order confirmed',
  processing: 'Order processing',
  ready_for_delivery: 'Ready for delivery',
  out_for_delivery: 'Out for delivery',
  delivered: 'Order delivered',
  cancelled: 'Order cancelled',
};
export function orderEmailContent(event: Event, origin: string) {
  const title =
    event.status === 'pending' && event.paymentStatus === 'paid'
      ? 'Order placed and payment confirmed'
      : titles[event.status] || 'Order updated';
  const details = `Order: ${event.orderNumber} | Total: BDT ${event.totalAmount.toFixed(2)} | Payment: ${event.paymentStatus}`;
  const url = new URL('/dashboard?view=my-orders', origin).href;
  return {
    subject: `nitya: ${title}`,
    text: `${title}\n${details}\n${url}`,
    html: `<div style="background:#f5f5f5;padding:24px;font-family:Arial,sans-serif;color:#080808"><div style="max-width:560px;margin:auto;background:white;padding:24px;border-radius:18px"><div style="font-size:30px">nitya</div><p style="color:#666">everyday needs, simplified.</p><h2>${escapeHtml(title)}</h2><p>${escapeHtml(details)}</p><a style="display:inline-block;background:#C5F36B;color:#080808;padding:12px 20px;border-radius:20px;text-decoration:none" href="${escapeHtml(url)}">My orders</a></div></div>`,
  };
}
const b64 = (value: string) =>
  Buffer.from(value)
    .toString('base64')
    .match(/.{1,76}/g)
    ?.join('\r\n') || '';
async function deliver(job: Job, recipient: string) {
  const env = process.env;
  const sender = env.GMAIL_SENDER_EMAIL || '';
  if (![sender, recipient].every((value) => /^[^\s<>@,;]+@[^\s<>@,;]+\.[^\s<>@,;]+$/.test(value)))
    return 'skipped';
  const tokenResponse = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    body: new URLSearchParams({
      client_id: env.GMAIL_CLIENT_ID || '',
      client_secret: env.GMAIL_CLIENT_SECRET || '',
      refresh_token: env.GMAIL_REFRESH_TOKEN || '',
      grant_type: 'refresh_token',
    }),
    signal: AbortSignal.timeout(10000),
  });
  if (!tokenResponse.ok) return 'failed';
  const token = (await tokenResponse.json()) as { access_token?: string };
  if (!token.access_token) return 'failed';
  const content = orderEmailContent(job, env.BETTER_AUTH_URL || 'http://localhost:3000');
  const boundary = 'nitya-order-alternative';
  const raw = [
    'From: nitya <' + sender + '>',
    'To: ' + recipient,
    'Subject: ' + content.subject,
    'MIME-Version: 1.0',
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
    '',
    `--${boundary}`,
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    b64(content.text),
    `--${boundary}`,
    'Content-Type: text/html; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    b64(content.html),
    `--${boundary}--`,
    '',
  ].join('\r\n');
  try {
    const response = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token.access_token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ raw: Buffer.from(raw).toString('base64url') }),
      signal: AbortSignal.timeout(10000),
    });
    return response.ok ? 'sent' : response.status >= 500 ? 'uncertain' : 'failed';
  } catch {
    return 'uncertain';
  }
}
export function startOrderEmails(db: Db) {
  let running = false;
  let stopped = false;
  async function sweep() {
    if (running || stopped || !recoveryConfigured(process.env)) return;
    running = true;
    try {
      await queue(db).updateMany(
        { state: 'sending', claimedAt: { $lt: new Date(Date.now() - 300000) } },
        { $set: { state: 'uncertain', finishedAt: new Date() } },
      );
      for (let count = 0; count < 5 && !stopped; count++) {
        const job = await queue(db).findOneAndUpdate(
          { state: 'pending' },
          { $set: { state: 'sending', claimedAt: new Date() } },
          { sort: { createdAt: 1, _id: 1 }, returnDocument: 'after' },
        );
        if (!job) break;
        let state: Job['state'] = 'failed';
        try {
          const user = await db
            .collection<{ _id: string | ObjectId; email?: string; blocked?: boolean }>('user')
            .findOne({
              _id: {
                $in: ObjectId.isValid(job.customerId)
                  ? [job.customerId, new ObjectId(job.customerId)]
                  : [job.customerId],
              },
            });
          state = user?.email && !user.blocked ? await deliver(job, user.email) : 'skipped';
        } catch {
          state = 'failed';
        }
        await queue(db).updateOne(
          { _id: job._id, state: 'sending' },
          { $set: { state, finishedAt: new Date() } },
        );
      }
    } catch {
      console.warn('Order notification scan deferred');
    } finally {
      running = false;
    }
  }
  const timer = setInterval(() => {
    void sweep();
  }, 15000);
  timer.unref();
  void sweep();
  return () => {
    stopped = true;
    clearInterval(timer);
  };
}

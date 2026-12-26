import { Router } from 'express';
import { ObjectId, type Db, type MongoClient } from 'mongodb';
import type { Auth } from '../auth.ts';
import { requireRole, type Role } from '../middleware/access.ts';

type User = {
  _id: string | ObjectId;
  name: string;
  email: string;
  role: Role;
  active?: boolean;
  blocked?: boolean;
  storeId?: string;
  updatedAt?: Date;
};
const roles = ['customer', 'manager', 'admin'];
function settings(row: User) {
  return { role: row.role, active: row.active === true, blocked: row.blocked === true };
}
function publicUser(row: User) {
  return { id: String(row._id), name: row.name, email: row.email, ...settings(row) };
}
function identifiers(id: string) {
  return ObjectId.isValid(id) ? [id, new ObjectId(id)] : [id];
}
export function adminUsers(auth: Auth, db: Db, client?: MongoClient) {
  const router = Router();
  const users = db.collection<User>('user');
  const audit = db.collection('admin_audit');
  const guard = requireRole(auth, 'admin');
  router.get('/users', guard, async (_req, res) => {
    const rows = await users
      .find({}, { projection: { name: 1, email: 1, role: 1, active: 1, blocked: 1 } })
      .sort({ name: 1, _id: 1 })
      .toArray();
    res.json({ data: rows.map(publicUser) });
  });
  router.get('/users/audit', guard, async (_req, res) => {
    const rows = await audit
      .find({}, { projection: { actor: 1, target: 1, before: 1, after: 1, createdAt: 1 } })
      .sort({ createdAt: -1, _id: -1 })
      .limit(50)
      .toArray();
    res.json({ data: rows.map(({ _id, ...row }) => ({ id: String(_id), ...row })) });
  });
  router.patch(['/users/:id', '/managers/:id'], guard, async (req, res) => {
    const id = req.params.id;
    const legacy = req.path.startsWith('/managers/');
    const { role, active, blocked } = req.body ?? {};
    if (
      typeof id !== 'string' ||
      !id ||
      id.length > 128 ||
      typeof active !== 'boolean' ||
      (!legacy && (!roles.includes(role) || typeof blocked !== 'boolean'))
    ) {
      res.status(400).json({ error: { message: 'Invalid account settings.' } });
      return;
    }
    if (!client) {
      res.status(503).json({ error: { message: 'Account changes temporarily unavailable.' } });
      return;
    }
    const actorId = String(res.locals.user.id);
    const ids = identifiers(id);
    const result = await client.withSession((session) =>
      session.withTransaction(async () => {
        // Serialize permission changes, including changes to the acting administrator.
        await db
          .collection<{ _id: string; revision: number }>('admin_guards')
          .updateOne({ _id: 'permissions' }, { $inc: { revision: 1 } }, { upsert: true, session });
        const actor = await users.findOne(
          {
            _id: { $in: identifiers(actorId) },
            role: 'admin',
            active: true,
            blocked: { $ne: true },
          },
          { session },
        );
        if (!actor)
          return { status: 403, message: 'Administrator access no longer granted.' } as const;
        const target = await users.findOne({ _id: { $in: ids } }, { session });
        if (!target || (legacy && (target.role !== 'manager' || target.blocked === true)))
          return { status: 404, message: 'Account not found.' } as const;
        if (String(target._id) === actorId)
          return { status: 403, message: 'You cannot change your own permissions.' } as const;
        const nextRole: Role = legacy ? 'manager' : role;
        const nextBlocked: boolean = legacy ? target.blocked === true : blocked;
        const nextActive = nextRole === 'manager' ? active : true;
        if (nextRole === 'admin' && nextBlocked)
          return {
            status: 400,
            message: 'Unblock the account or select a non-admin role first.',
          } as const;
        if (
          target.role === 'admin' &&
          target.active === true &&
          target.blocked !== true &&
          (nextRole !== 'admin' || nextBlocked)
        ) {
          const remaining = await users.countDocuments(
            { _id: { $ne: target._id }, role: 'admin', active: true, blocked: { $ne: true } },
            { session },
          );
          if (!remaining)
            return {
              status: 409,
              message: 'At least one active administrator must remain.',
            } as const;
        }
        const before = settings(target);
        const after = { role: nextRole, active: nextActive, blocked: nextBlocked };
        if (
          before.role === after.role &&
          before.active === after.active &&
          before.blocked === after.blocked &&
          !(nextRole === 'manager' && nextActive && !target.storeId)
        )
          return { status: 200, data: publicUser(target) } as const;
        const row = await users.findOneAndUpdate(
          { _id: target._id },
          {
            $set: {
              ...after,
              updatedAt: new Date(),
              ...(nextRole === 'manager' && nextActive
                ? { storeId: target.storeId || String(target._id) }
                : {}),
            },
          },
          { returnDocument: 'after', session },
        );
        if (!row) throw new Error('Account update failed.');
        await db.collection('session').deleteMany({ userId: { $in: ids } }, { session });
        await audit.insertOne(
          {
            actor: { id: actorId, name: actor.name },
            target: { id: String(target._id), name: target.name },
            before,
            after,
            createdAt: new Date(),
          },
          { session },
        );
        return { status: 200, data: publicUser(row) } as const;
      }),
    );
    if (result.status !== 200) {
      res.status(result.status).json({ error: { message: result.message } });
      return;
    }
    res.json({ data: legacy ? { id: result.data.id, active: result.data.active } : result.data });
  });
  return router;
}

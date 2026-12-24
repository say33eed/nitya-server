import { Router } from 'express';
import { ObjectId, type Db } from 'mongodb';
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
function publicUser(row: User) {
  return {
    id: String(row._id),
    name: row.name,
    email: row.email,
    role: row.role,
    active: row.active === true,
    blocked: row.blocked === true,
  };
}
export function adminUsers(auth: Auth, db: Db) {
  const router = Router();
  const users = db.collection<User>('user');
  router.use(requireRole(auth, 'admin'));
  router.get('/', async (_req, res) => {
    const rows = await users
      .find({}, { projection: { name: 1, email: 1, role: 1, active: 1, blocked: 1 } })
      .sort({ name: 1, _id: 1 })
      .toArray();
    res.json({ data: rows.map(publicUser) });
  });
  router.patch('/:id', async (req, res) => {
    const id = req.params.id;
    const { role, active, blocked } = req.body ?? {};
    if (
      typeof id !== 'string' ||
      !id ||
      id.length > 128 ||
      !roles.includes(role) ||
      typeof active !== 'boolean' ||
      typeof blocked !== 'boolean'
    ) {
      res.status(400).json({ error: { message: 'Invalid account settings.' } });
      return;
    }
    const ids: (string | ObjectId)[] = [id];
    if (ObjectId.isValid(id)) ids.push(new ObjectId(id));
    const target = await users.findOne({ _id: { $in: ids } });
    if (!target) {
      res.status(404).json({ error: { message: 'User not found.' } });
      return;
    }
    if (String(target._id) === res.locals.user.id || target.role === 'admin') {
      res
        .status(403)
        .json({ error: { message: 'Administrator accounts cannot be modified here.' } });
      return;
    }
    const row = await users.findOneAndUpdate(
      { _id: target._id, role: target.role, updatedAt: target.updatedAt ?? { $exists: false } },
      {
        $set: {
          role,
          active: role === 'manager' ? active : true,
          blocked,
          updatedAt: new Date(),
          ...(role === 'manager' && active
            ? { storeId: target.storeId || String(target._id) }
            : {}),
        },
      },
      { returnDocument: 'after' },
    );
    if (!row) {
      res.status(409).json({ error: { message: 'Account changed. Reload and try again.' } });
      return;
    }
    if (blocked || role !== target.role || (target.active === true && !active)) {
      await db.collection('session').deleteMany({ userId: { $in: ids } });
    }
    res.json({ data: publicUser(row) });
  });
  return router;
}

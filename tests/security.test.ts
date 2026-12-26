import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { SignJWT } from 'jose';
import { test } from './runner.mjs';
import { issueAccessToken, verifyAccessToken } from '../src/access-token.ts';
import { canAccess } from '../src/middleware/access.ts';
import { validGatewayPayment } from '../src/payment-validation.ts';

const secret = 'test-only-secret-not-used-in-production';

test('JWT binds user and session and rejects wrong secret and tampering', async () => {
  const token = await issueAccessToken(secret, 'user', 'session');
  assert.deepEqual(await verifyAccessToken(secret, token), {
    userId: 'user',
    sessionId: 'session',
  });
  await assert.rejects(verifyAccessToken('wrong-secret', token));
  const parts = token.split('.');
  parts[2] = (parts[2]!.startsWith('A') ? 'B' : 'A') + parts[2]!.slice(1);
  await assert.rejects(verifyAccessToken(secret, parts.join('.')));
});

test('JWT rejects expired tokens and wrong audience', async () => {
  const key = createHmac('sha256', secret).update('nitya:access-token:v1').digest();
  for (const [audience, expiry] of [
    ['nitya-api', 1],
    ['wrong-api', 4102444800],
  ] as const) {
    const token = await new SignJWT({ sid: 'session' })
      .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
      .setIssuer('nitya')
      .setAudience(audience)
      .setSubject('user')
      .setIssuedAt()
      .setExpirationTime(expiry)
      .sign(key);
    await assert.rejects(verifyAccessToken(secret, token));
  }
});

test('blocked users cannot access any role', () => {
  for (const role of ['admin', 'manager', 'customer'] as const) {
    assert.equal(canAccess({ role, active: true, blocked: true, storeId: 'store' }, [role]), false);
  }
});

test('payment confirmation requires matching transaction, amount, currency and risk', () => {
  const record = {
    status: 'VALID',
    tran_id: 'checkout',
    amount: '12.50',
    currency: 'BDT',
    risk_level: '0',
  };
  assert.equal(validGatewayPayment(record, 'checkout', 1250), true);
  assert.equal(validGatewayPayment({ ...record, status: 'VALIDATED' }, 'checkout', 1250), true);
  for (const change of [
    { status: 'FAILED' },
    { tran_id: 'other' },
    { amount: '12.51' },
    { amount: '12.5001' },
    { currency: 'USD' },
    { risk_level: '1' },
    { risk_level: undefined },
  ]) {
    assert.equal(validGatewayPayment({ ...record, ...change }, 'checkout', 1250), false);
  }
});

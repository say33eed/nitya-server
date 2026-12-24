import { createHmac } from 'node:crypto';
import { SignJWT, jwtVerify } from 'jose';

export const accessCookie = 'nitya_access';
export const accessLifetime = 15 * 60;
const issuer = 'nitya';
const audience = 'nitya-api';

function signingKey(secret: string) {
  return createHmac('sha256', secret).update('nitya:access-token:v1').digest();
}

export function issueAccessToken(secret: string, userId: string, sessionId: string) {
  return new SignJWT({ sid: sessionId })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setIssuer(issuer)
    .setAudience(audience)
    .setSubject(userId)
    .setIssuedAt()
    .setExpirationTime(`${accessLifetime}s`)
    .sign(signingKey(secret));
}

export async function verifyAccessToken(secret: string, token: string) {
  const { payload } = await jwtVerify(token, signingKey(secret), {
    algorithms: ['HS256'],
    issuer,
    audience,
    typ: 'JWT',
    requiredClaims: ['sub', 'sid', 'iat', 'exp'],
  });
  if (typeof payload.sub !== 'string' || typeof payload.sid !== 'string') {
    throw new Error('Invalid access token identity');
  }
  return { userId: payload.sub, sessionId: payload.sid };
}

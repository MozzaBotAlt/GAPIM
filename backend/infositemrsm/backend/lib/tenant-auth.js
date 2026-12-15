import { SignJWT, jwtVerify } from 'jose';

const TOKEN_ISSUER = 'infositemrsm';
const TOKEN_LIFETIME = '30d';

function signingKey() {
  const secret = process.env.JWT_SECRET;
  if (!secret || secret.length < 32) {
    throw new Error('JWT_SECRET must contain at least 32 characters.');
  }
  return new TextEncoder().encode(secret);
}

export async function createTenantToken(clientKey, folderPath) {
  return new SignJWT({ clientKey, folderPath })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuer(TOKEN_ISSUER)
    .setIssuedAt()
    .setExpirationTime(TOKEN_LIFETIME)
    .sign(signingKey());
}

export async function verifyTenantToken(token) {
  if (!token) {
    throw new Error('Missing bearer token.');
  }
  const { payload } = await jwtVerify(token, signingKey(), {
    algorithms: ['HS256'],
    issuer: TOKEN_ISSUER
  });
  if (
    typeof payload.clientKey !== 'string' ||
    typeof payload.folderPath !== 'string' ||
    payload.folderPath !== `/clients/${payload.clientKey}/`
  ) {
    throw new Error('Invalid tenant claims.');
  }
  return { clientKey: payload.clientKey, folderPath: payload.folderPath };
}

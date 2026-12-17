import { SignJWT, jwtVerify } from 'jose';

const TOKEN_LIFETIME = '30d';

function signingKey() {
  const secret = process.env.JWT_SECRET;
  if (!secret || secret.length < 32) {
    throw new Error('JWT_SECRET must contain at least 32 characters.');
  }
  return new TextEncoder().encode(secret);
}

export function createTokenService(issuer) {
  async function createRoleToken(claims) {
    return new SignJWT(claims)
      .setProtectedHeader({ alg: 'HS256' })
      .setIssuer(issuer)
      .setIssuedAt()
      .setExpirationTime(TOKEN_LIFETIME)
      .sign(signingKey());
  }

  async function createTenantToken(clientKey, folderPath, tokenVersion = 1) {
    return createRoleToken({ clientKey, folderPath, role: 'display', tokenVersion });
  }

  async function createManagerToken(clientKey, folderPath, tokenVersion) {
    return createRoleToken({ clientKey, folderPath, role: 'manager', tokenVersion });
  }

  async function createOwnerToken(tokenVersion) {
    return createRoleToken({ role: 'owner', tokenVersion });
  }

  async function verifyTenantToken(token) {
    if (!token) throw new Error('Missing bearer token.');
    const { payload } = await jwtVerify(token, signingKey(), {
      algorithms: ['HS256'],
      issuer
    });
    const role = payload.role;
    if (
      typeof payload.clientKey !== 'string' ||
      typeof payload.folderPath !== 'string' ||
      payload.folderPath !== `/clients/${payload.clientKey}/` ||
      !['display', 'manager'].includes(role) ||
      !Number.isInteger(payload.tokenVersion)
    ) {
      throw new Error('Invalid tenant claims.');
    }
    return {
      clientKey: payload.clientKey,
      folderPath: payload.folderPath,
      role,
      tokenVersion: payload.tokenVersion
    };
  }

  async function verifyOwnerToken(token) {
    if (!token) throw new Error('Missing bearer token.');
    const { payload } = await jwtVerify(token, signingKey(), {
      algorithms: ['HS256'],
      issuer
    });
    if (payload.role !== 'owner' || !Number.isInteger(payload.tokenVersion)) {
      throw new Error('Invalid owner claims.');
    }
    return { role: 'owner', tokenVersion: payload.tokenVersion };
  }

  return { createTenantToken, createManagerToken, createOwnerToken, verifyTenantToken, verifyOwnerToken };
}

export const {
  createTenantToken, createManagerToken, createOwnerToken, verifyTenantToken, verifyOwnerToken,
} = createTokenService('infositemrsm');

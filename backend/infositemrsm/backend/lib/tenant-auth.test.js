import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createManagerToken,
  createOwnerToken,
  createTenantToken,
  verifyOwnerToken,
  verifyTenantToken
} from './tenant-auth.js';

process.env.JWT_SECRET = 'test-secret-with-at-least-thirty-two-characters';

test('tenant token verifies its signed client key and folder', async () => {
  const token = await createTenantToken('lgk', '/clients/lgk/');
  assert.deepEqual(await verifyTenantToken(token), {
    clientKey: 'lgk',
    folderPath: '/clients/lgk/',
    role: 'display',
    tokenVersion: 1
  });
});

test('manager token has a scoped role and token version', async () => {
  const token = await createManagerToken('lgk', '/clients/lgk/', 3);
  assert.deepEqual(await verifyTenantToken(token), {
    clientKey: 'lgk',
    folderPath: '/clients/lgk/',
    role: 'manager',
    tokenVersion: 3
  });
});

test('owner token cannot be verified as a tenant token', async () => {
  const token = await createOwnerToken(2);
  assert.deepEqual(await verifyOwnerToken(token), { role: 'owner', tokenVersion: 2 });
  await assert.rejects(verifyTenantToken(token));
});

test('tenant token rejects a folder that does not match its client key', async () => {
  await assert.rejects(createTenantToken('mrsm', '/clients/other/').then(verifyTenantToken));
});

test('tenant token rejects an invalid signature', async () => {
  const token = await createTenantToken('lgk', '/clients/lgk/');
  const [header, payload, signature] = token.split('.');
  const altered = `${signature[0] === 'A' ? 'B' : 'A'}${signature.slice(1)}`;
  await assert.rejects(verifyTenantToken(`${header}.${payload}.${altered}`));
});

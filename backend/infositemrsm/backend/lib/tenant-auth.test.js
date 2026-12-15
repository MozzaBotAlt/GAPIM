import assert from 'node:assert/strict';
import test from 'node:test';
import { createTenantToken, verifyTenantToken } from './tenant-auth.js';

process.env.JWT_SECRET = 'test-secret-with-at-least-thirty-two-characters';

test('tenant token verifies its signed client key and folder', async () => {
  const token = await createTenantToken('mrsm', '/clients/mrsm/');
  assert.deepEqual(await verifyTenantToken(token), {
    clientKey: 'mrsm',
    folderPath: '/clients/mrsm/'
  });
});

test('tenant token rejects a folder that does not match its client key', async () => {
  await assert.rejects(createTenantToken('mrsm', '/clients/other/').then(verifyTenantToken));
});

test('tenant token rejects an invalid signature', async () => {
  const token = await createTenantToken('mrsm', '/clients/mrsm/');
  await assert.rejects(verifyTenantToken(`${token.slice(0, -1)}x`));
});

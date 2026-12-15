import { randomBytes } from 'node:crypto';
import bcrypt from 'bcryptjs';

const [clientKey, folderPath] = process.argv.slice(2);
if (!/^[a-z0-9][a-z0-9-]*$/.test(clientKey || '') || folderPath !== `/clients/${clientKey}/`) {
  console.error('Usage: node scripts/provision-client.mjs <client-key> /clients/<client-key>/');
  process.exitCode = 1;
} else {
  const accessCode = randomBytes(8).toString('hex').toUpperCase();
  const adminPassword = randomBytes(24).toString('base64url');
  const [accessHash, adminHash] = await Promise.all([
    bcrypt.hash(accessCode, 12),
    bcrypt.hash(adminPassword, 12)
  ]);
  const quote = (value) => `'${value.replaceAll("'", "''")}'`;

  console.log('Run this SQL against the Neon database:');
  console.log(
    `INSERT INTO client_apps (client_key, folder_path, access_code, admin_password_hash) VALUES (${quote(clientKey)}, ${quote(folderPath)}, ${quote(accessHash)}, ${quote(adminHash)});`
  );
  console.log('\nOne-time access code (share only with this client):');
  console.log(accessCode);
  console.log('\nInitial admin password (stored hashed; separate admin login is not yet enabled):');
  console.log(adminPassword);
}

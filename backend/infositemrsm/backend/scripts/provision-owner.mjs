import { randomBytes } from 'node:crypto';
import bcrypt from 'bcryptjs';

const accessCode = randomBytes(20).toString('hex').toUpperCase();
const accessHash = await bcrypt.hash(accessCode, 12);
const quote = (value) => `'${value.replaceAll("'", "''")}'`;

console.log('Run this SQL once against the PostgreSQL database configured for GAPIM:');
console.log(
  `INSERT INTO infositemrsm_owner_credentials (singleton, access_code_hash) VALUES (TRUE, ${quote(accessHash)});`
);
console.log('\nOne-time owner master code (share only with trusted team members):');
console.log(accessCode);
console.log('\nDo not rerun this script to rotate the code; use the owner console.');

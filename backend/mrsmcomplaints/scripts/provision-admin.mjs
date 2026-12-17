import { randomBytes } from "node:crypto";
import bcrypt from "bcryptjs";

const code = randomBytes(18).toString("hex").toUpperCase();
const hash = await bcrypt.hash(code, 12);
const quote = (value) => `'${value.replaceAll("'", "''")}'`;

console.log("Save this one-time MRSM complaint admin code securely:");
console.log(code);
console.log("");
console.log("Run this SQL against the GAPIM Neon database:");
console.log(
  `INSERT INTO mrsm_complaint_credentials (role, access_code_hash, token_version)\nVALUES ('admin', ${quote(hash)}, 1)\nON CONFLICT (role) DO NOTHING;`,
);
console.log("");
console.log("After signing in, rotate the code from the admin console if desired.");

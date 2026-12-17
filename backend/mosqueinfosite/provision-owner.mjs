import { randomBytes } from "node:crypto";
import bcrypt from "bcryptjs";

const code = randomBytes(20).toString("hex").toUpperCase();
const hash = await bcrypt.hash(code, 12);
console.log("Run this SQL once against the GAPIM PostgreSQL database after startup migrations:");
console.log(`INSERT INTO mosqueinfosite.infositemrsm_owner_credentials (singleton, access_code_hash) VALUES (TRUE, '${hash}');`);
console.log("\nOne-time mosque owner code (store securely):");
console.log(code);
console.log("\nUse the mosque owner console to rotate this code.");

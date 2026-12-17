import { SignJWT, jwtVerify } from "jose";

const issuer = "mrsm-online-complaints";

function signingKey() {
  const secret =
    process.env.MRSM_COMPLAINT_JWT_SECRET ||
    process.env.JWT_SECRET ||
    "";
  if (secret.length < 32) {
    throw new Error(
      "MRSM_COMPLAINT_JWT_SECRET or JWT_SECRET must contain at least 32 characters.",
    );
  }
  return new TextEncoder().encode(secret);
}

export async function createComplaintSessionToken(role, tokenVersion) {
  const lifetime = role === "admin" ? "8h" : "24h";
  return new SignJWT({ role, tokenVersion })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuer(issuer)
    .setIssuedAt()
    .setExpirationTime(lifetime)
    .sign(signingKey());
}

export async function verifyComplaintSessionToken(token) {
  if (!token) {
    throw new Error("Missing bearer token.");
  }
  const { payload } = await jwtVerify(token, signingKey(), {
    algorithms: ["HS256"],
    issuer,
  });
  if (
    !["staff", "admin"].includes(payload.role) ||
    !Number.isInteger(payload.tokenVersion)
  ) {
    throw new Error("Invalid complaint session.");
  }
  return {
    role: payload.role,
    tokenVersion: payload.tokenVersion,
  };
}

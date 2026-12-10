import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  applicationDefault,
  cert,
  getApps,
  initializeApp,
} from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { FieldValue, getFirestore } from "firebase-admin/firestore";
import { getMessaging } from "firebase-admin/messaging";
import { trackGa4Event } from "./ga4.js";

const backendDirectory = path.dirname(fileURLToPath(import.meta.url));
const appName = "gapim-server";

export const firebaseConfig = Object.freeze({
  apiKey: process.env.FIREBASE_API_KEY,
  authDomain: process.env.FIREBASE_AUTH_DOMAIN,
  projectId: process.env.FIREBASE_PROJECT_ID,
  storageBucket: process.env.FIREBASE_STORAGE_BUCKET,
  messagingSenderId: process.env.FIREBASE_MESSAGING_SENDER_ID,
  appId: process.env.FIREBASE_APP_ID,
  measurementId: process.env.FIREBASE_MEASUREMENT_ID,
});

let firebaseApp;

function configurationError(message, code, cause) {
  const error = new Error(message, { cause });
  error.code = code;
  return error;
}

function getAdminApp() {
  if (firebaseApp) {
    return firebaseApp;
  }

  firebaseApp = getApps().find((app) => app.name === appName);
  if (firebaseApp) {
    return firebaseApp;
  }

  let credential;
  let projectId = firebaseConfig.projectId;
  const credentialPath = process.env.FIREBASE_SERVICE_ACCOUNT_PATH;

  if (credentialPath) {
    const resolvedPath = path.isAbsolute(credentialPath)
      ? credentialPath
      : path.resolve(backendDirectory, credentialPath);
    let serviceAccount;
    try {
      serviceAccount = JSON.parse(readFileSync(resolvedPath, "utf8"));
    } catch (cause) {
      throw configurationError(
        "FIREBASE_SERVICE_ACCOUNT_PATH must point to a readable service-account JSON file.",
        "firebase/invalid-service-account",
        cause,
      );
    }

    if (
      typeof serviceAccount.project_id !== "string" ||
      typeof serviceAccount.client_email !== "string" ||
      typeof serviceAccount.private_key !== "string"
    ) {
      throw configurationError(
        "The Firebase service-account file is missing required credentials.",
        "firebase/invalid-service-account",
      );
    }
    if (projectId && projectId !== serviceAccount.project_id) {
      throw configurationError(
        "FIREBASE_PROJECT_ID does not match the service-account project.",
        "firebase/invalid-service-account",
      );
    }

    projectId = projectId || serviceAccount.project_id;
    credential = cert(serviceAccount);
  } else if (
    process.env.GOOGLE_APPLICATION_CREDENTIALS ||
    process.env.FIREBASE_USE_APPLICATION_DEFAULT_CREDENTIALS === "true"
  ) {
    credential = applicationDefault();
  } else {
    throw configurationError(
      "Firebase Admin credentials are not configured.",
      "firebase/not-configured",
    );
  }

  firebaseApp = initializeApp(
    { credential, ...(projectId ? { projectId } : {}) },
    appName,
  );
  return firebaseApp;
}

const invalidTokenCodes = new Set([
  "auth/argument-error",
  "auth/id-token-expired",
  "auth/id-token-revoked",
  "auth/invalid-id-token",
  "auth/user-disabled",
]);

export async function verifyFirebaseToken(req, res, next) {
  const authorization = req.get("Authorization") || "";
  const match = /^Bearer\s+(.+)$/i.exec(authorization);
  if (!match) {
    return res.status(401).json({ error: "unauthorized" });
  }

  try {
    req.firebaseUser = await getAuth(getAdminApp()).verifyIdToken(match[1]);
    return next();
  } catch (error) {
    if (error.code === "firebase/not-configured") {
      return res.status(503).json({ error: "firebase_not_configured" });
    }
    if (error.code === "firebase/invalid-service-account") {
      console.error("Firebase Admin configuration is invalid:", error.message);
      return res.status(503).json({ error: "firebase_configuration_invalid" });
    }
    if (invalidTokenCodes.has(error.code)) {
      return res.status(401).json({ error: "unauthorized" });
    }

    console.error("Firebase token verification failed:", error.message);
    return res.status(503).json({ error: "firebase_auth_unavailable" });
  }
}

export async function logServerActivity({ uid, action, metadata = {} }) {
  const record = await getFirestore(getAdminApp())
    .collection("server_activity")
    .add({
      uid,
      action,
      metadata,
      createdAt: FieldValue.serverTimestamp(),
    });
  return record.id;
}

export async function getRecentServerLogs(limit = 15) {
  const safeLimit = Number.isInteger(limit) ? Math.min(Math.max(limit, 1), 100) : 15;
  const snapshot = await getFirestore(getAdminApp())
    .collection("server_activity")
    .orderBy("createdAt", "desc")
    .limit(safeLimit)
    .get();
  return snapshot.docs.map((document) => ({ id: document.id, ...document.data() }));
}

export async function sendPushNotification({ fcmToken, title, body }) {
  return getMessaging(getAdminApp()).send({
    token: fcmToken,
    notification: { title, body },
  });
}

export function trackServerAnalytics(eventName, params = {}, clientId) {
  return trackGa4Event(eventName, params, { clientId });
}


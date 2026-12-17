const REPORTER_ROLES = new Set(["student", "teacher", "staff", "guardian", "other"]);
const CATEGORIES = new Set([
  "academic",
  "cleanliness",
  "facilities",
  "food",
  "hostel",
  "safety",
  "technology",
  "welfare",
  "other",
]);
const STATUSES = new Set(["new", "in_progress", "resolved"]);

export class ValidationError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.name = "ValidationError";
    this.status = status;
  }
}

export function cleanText(value, label, { min = 0, max, required = true } = {}) {
  if (typeof value !== "string") {
    if (!required && (value === undefined || value === null)) return "";
    throw new ValidationError(`${label} must be text.`);
  }
  const cleaned = value.trim();
  if (required && cleaned.length < min) {
    throw new ValidationError(`${label} must contain at least ${min} characters.`);
  }
  if (cleaned.length > max) {
    throw new ValidationError(`${label} must be ${max} characters or fewer.`);
  }
  return cleaned;
}

export function cleanInstitutionSlug(value) {
  const slug = cleanText(value, "MRSM institution", { min: 2, max: 64 });
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) {
    throw new ValidationError("MRSM institution is invalid.");
  }
  return slug;
}

export function validateIdempotencyKey(value) {
  const key = cleanText(value, "Submission key", { min: 16, max: 128 });
  if (!/^[a-zA-Z0-9_-]+$/.test(key)) {
    throw new ValidationError("Submission key is invalid.");
  }
  return key;
}

export function validateComplaintInput(body) {
  const institutionSlug = cleanInstitutionSlug(body?.institutionSlug);
  const reporterName = cleanText(body?.reporterName, "Reporter name", {
    min: 2,
    max: 120,
  });
  const reporterRole = cleanText(body?.reporterRole, "Reporter role", {
    min: 2,
    max: 20,
  }).toLowerCase();
  const reporterCredential = cleanText(
    body?.reporterCredential,
    "Reporter credential",
    { min: 2, max: 128 },
  );
  const category = cleanText(body?.category, "Category", {
    min: 2,
    max: 32,
  }).toLowerCase();
  const status = "new";

  if (!REPORTER_ROLES.has(reporterRole)) {
    throw new ValidationError("Reporter role is not supported.");
  }
  if (!CATEGORIES.has(category)) {
    throw new ValidationError("Complaint category is not supported.");
  }
  if (!STATUSES.has(status)) {
    throw new ValidationError("Complaint status is invalid.");
  }

  return {
    institutionSlug,
    reporterName,
    reporterRole,
    reporterCredential,
    category,
    location: cleanText(body?.location, "Location", { min: 2, max: 160 }),
    title: cleanText(body?.title, "Title", { min: 8, max: 160 }),
    description: cleanText(body?.description, "Description", {
      min: 20,
      max: 5000,
    }),
  };
}

export function validateInstitutionInput(body, { partial = false } = {}) {
  const slug = partial
    ? undefined
    : cleanInstitutionSlug(body?.slug);
  const name = cleanText(body?.name, "Institution name", {
    min: 3,
    max: 160,
    required: !partial,
  });
  const shortName = cleanText(body?.shortName, "Short name", {
    min: 2,
    max: 80,
    required: !partial,
  });
  const region = cleanText(body?.region, "Region", {
    min: 0,
    max: 120,
    required: false,
  });
  const status = body?.status === undefined
    ? undefined
    : cleanText(body.status, "Institution status", { min: 3, max: 20 });
  if (status && !["active", "suspended"].includes(status)) {
    throw new ValidationError("Institution status is invalid.");
  }
  return {
    ...(slug ? { slug } : {}),
    ...(name ? { name } : {}),
    ...(shortName ? { shortName } : {}),
    ...(body?.region !== undefined ? { region } : {}),
    ...(status ? { status } : {}),
  };
}

export function validateStatusInput(body) {
  const status = cleanText(body?.status, "Status", { min: 3, max: 16 }).toLowerCase();
  if (!["in_progress", "resolved"].includes(status)) {
    throw new ValidationError("Staff can only set a complaint to in progress or resolved.");
  }
  const note = cleanText(body?.note, "Status note", {
    min: 3,
    max: 2000,
    required: status === "resolved",
  });
  return { status, note };
}

export function publicComplaint(row) {
  const payload = row.payload || {};
  return {
    id: row.reference,
    reference: row.reference,
    institution: {
      slug: row.institution_slug,
      name: row.institution_name,
      shortName: row.institution_short_name,
    },
    reporter: {
      name: payload.reporterName,
      role: payload.reporterRole,
    },
    category: payload.category,
    location: payload.location,
    title: payload.title,
    description: payload.description,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    image: payload.issueImage || null,
    resolution: payload.resolution || null,
    events: Array.isArray(row.events) ? row.events : undefined,
  };
}

export { CATEGORIES, REPORTER_ROLES };

export function recordComplaintAudit(queryable, {
  actorRole,
  complaintId = null,
  action,
  details = {},
}) {
  return queryable.query(
    `INSERT INTO mrsm_complaint_audit
       (actor_role, complaint_id, action, details)
     VALUES ($1, $2, $3, $4::jsonb)`,
    [actorRole, complaintId, action, JSON.stringify(details)],
  );
}

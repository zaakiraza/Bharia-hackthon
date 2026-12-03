// Audit log writer. Handbook section 22.
export function audit(ctx, req, { action, entity, entityId, before = null, after = null }) {
  ctx.db
    .prepare(
      `INSERT INTO audit_log (at, actor_id, action, entity, entity_id, before_json, after_json, ip)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      ctx.clock.now().toISOString(),
      req?.user?.id ?? null,
      action,
      entity,
      String(entityId),
      before === null ? null : JSON.stringify(before),
      after === null ? null : JSON.stringify(after),
      req?.ip ?? null,
    );
}

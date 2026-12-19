-- These two small queries run on every live board authorization. PL/pgSQL
-- can reuse the plans within a pooled connection. Only the plans are shared:
-- subscription, clock and active board ordering are read on every invocation.
-- Preserve the policy and NULL semantics of 104_billing_limits.sql.
CREATE OR REPLACE FUNCTION billing_unlimited(p_owner uuid)
RETURNS boolean LANGUAGE plpgsql STABLE AS $$
BEGIN
  RETURN coalesce((
    SELECT is_admin OR (subscription_plan='pro' AND subscription_until>now())
    FROM account_users WHERE id=p_owner
  ),false);
END
$$;

CREATE OR REPLACE FUNCTION billing_readonly(p_board uuid)
RETURNS boolean LANGUAGE plpgsql STABLE AS $$
BEGIN
  RETURN coalesce((
    SELECT NOT billing_unlimited(b.owner_id) AND NOT EXISTS (
      SELECT 1 FROM (
        SELECT id FROM boards
        WHERE owner_id=b.owner_id AND deleted_at IS NULL
        ORDER BY billing_preferred DESC,created_at DESC,id LIMIT 5
      ) active WHERE active.id=b.id
    )
    FROM boards b WHERE b.id=p_board AND b.deleted_at IS NULL
  ),false);
END
$$;

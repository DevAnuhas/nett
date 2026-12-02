-- Security-definer functions must not be callable by clients unless they only act on auth.uid().
-- nett.on_auth_user_created() (0001) kept the default PUBLIC execute grant. A trigger function
-- cannot be called directly, but nothing should rely on that: revoke it. Firing a trigger does
-- not check EXECUTE, so new-user bootstrap is unaffected. Enforced by the RLS isolation suite.
revoke all on function nett.on_auth_user_created() from public, anon, authenticated;

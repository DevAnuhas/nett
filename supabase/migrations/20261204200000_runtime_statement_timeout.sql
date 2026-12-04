-- D-061: a statement that cannot finish fails fast instead of holding a pooled connection.
--
-- Production (4 Dec): pages hung until Vercel ended them at 300 s, and one session check was
-- cancelled by a statement timeout while the same query averages 1.3 ms. The web app's pool has
-- three connections per instance and Fluid compute shares them across many requests, so one stuck
-- statement stalls every request queued behind it. Nothing in nett_app's sessions bounded a
-- statement or a lock wait.
--
-- 15 s per statement is far above any real one (the slowest in production is under half a second;
-- whole import and question-group transactions run 6 to 9 s at 50 ms per round trip, made of many
-- short statements) and far below the platform's 300 s. 5 s for a lock wait: our transactions
-- lock only the owner's own rows, briefly; a longer wait means something is stuck.
-- Role defaults apply at login, so this covers every pooled and direct nett_app session (the web
-- app, the edge functions and the scripts). Tests connect as postgres and are not affected.
alter role nett_app set statement_timeout = '15s';
alter role nett_app set lock_timeout = '5s';

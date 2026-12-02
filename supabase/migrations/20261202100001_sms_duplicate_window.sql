-- A Shortcut retry shifts received_at, so the fingerprint (sender, text, received_at) differs and
-- a second estimate was created. ingestSms now also treats the same sender's exact text received
-- within ±15 minutes as a duplicate; this index serves that lookup (RLS scopes it to the owner).
create index originals_sms_received_idx on nett.originals (owner_id, received_at) where kind = 'sms';

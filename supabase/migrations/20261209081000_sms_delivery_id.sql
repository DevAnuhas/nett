-- A phone's id for one bank SMS (D-133). The iPhone app sends one random UUID per message and the
-- same one when it retries that message, so ingest treats the same id with the same text as the
-- same message, and two identical texts with different ids (two identical purchases in one minute)
-- as two. The Shortcut and older app builds send none; their messages keep the ±15-minute
-- same-text window.
--
-- No text beyond what originals already hold. Insert-only like the rest of the row: authenticated
-- may update only (status, parse) on originals (column grant), so the id never changes.
alter table nett.originals add column delivery_id uuid;
alter table nett.originals
  add constraint originals_delivery_id_only_sms check (delivery_id is null or kind = 'sms');

-- The retry lookup: one owner's messages with this id (RLS scopes it to the owner).
create index originals_sms_delivery_idx on nett.originals (owner_id, delivery_id)
  where delivery_id is not null;

-- The review queue's held bank messages (D-128) count their 31 days from when they were held, which
-- can be long after the SMS arrived (parse->>'heldAt'), so the received_at index no longer narrows
-- that read. Held messages are among the few SMS left unrouted: index those, per owner.
create index originals_sms_unrouted_idx on nett.originals (owner_id) where kind = 'sms' and status = 'unrouted';

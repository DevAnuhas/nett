-- Keep the existing outbox and registration. A committed uncertain result prevents a
-- recovered lease from sending an alert whose provider response may have been lost.
alter table nett.notifications add column apns_result text
  check (apns_result in ('accepted', 'retired', 'rejected', 'uncertain', 'unavailable'));

-- A provider retry response applies to the binding, including other leased alerts.
alter table nett.apns_tokens add column apns_retry_after timestamptz;

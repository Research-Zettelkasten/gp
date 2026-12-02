-- Mainstreet assigns identity to the quote number. A customer can have multiple jobs.
-- The existing unique index on quote_number still makes repeated imports idempotent.
alter table public.outstanding_quotes
  drop constraint if exists outstanding_quotes_normalized_customer_name_key;

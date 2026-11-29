-- More Gmail inboxes per person, read-only, next to the main Google connection (which also carries Calendar, Drive and Sheets).
create table if not exists finance.gmail_accounts (
  id uuid primary key default gen_random_uuid(),
  user_id text not null,
  email text,
  access_enc text, refresh_enc text, expires_at timestamptz,
  granted_scopes text[] not null default '{}',
  enabled boolean not null default true,
  next_poll_at timestamptz not null default now(),
  last_polled_at timestamptz, last_error text,
  fetched_count integer not null default 0,
  state_hash text, state_expires_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists gmail_accounts_user on finance.gmail_accounts (user_id);
create unique index if not exists gmail_accounts_user_email on finance.gmail_accounts (user_id, lower(email)) where email is not null;
create index if not exists gmail_accounts_due on finance.gmail_accounts (next_poll_at) where enabled and refresh_enc is not null;
create index if not exists gmail_accounts_state on finance.gmail_accounts (state_hash) where state_hash is not null;
-- Which inbox an import reads; null = the main Google connection.
alter table finance.gmail_import add column if not exists account_id uuid;

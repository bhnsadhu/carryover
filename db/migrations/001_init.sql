create table users (
  id uuid primary key default gen_random_uuid(),
  google_sub text not null unique,
  email text not null,
  -- Set for Google Workspace accounts. Tells us whether mail to this address reaches Google.
  workspace_domain text,
  time_zone text not null default 'UTC',
  refresh_token text,
  access_token text,
  access_expires_at timestamptz,
  google_state text not null default 'ok' check (google_state in ('ok', 'reconnect')),
  created_at timestamptz not null default now()
);

create table sessions (
  token_hash text primary key,
  user_id uuid not null references users on delete cascade,
  expires_at timestamptz not null
);
create index sessions_user on sessions (user_id);

-- One Outlook calendar, reached by Microsoft sign-in or by a published link.
create table sources (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users on delete cascade,
  kind text not null check (kind in ('microsoft', 'link')),
  label text not null,
  -- Fingerprint of the account or link, so the same calendar can't be added twice.
  identity text not null,
  -- Refresh token or link, encrypted.
  secret text not null,
  access_token text,
  access_expires_at timestamptz,

  -- The Google calendar this source writes to. Carryover creates it and owns nothing else.
  calendar_id text,
  state text not null default 'active' check (state in ('active', 'paused', 'reconnect', 'calendar_missing')),
  skip_duplicates boolean not null default true,
  fallback_reminder int default 10,

  -- `changes` goes up when Outlook says something moved. Behind means there is work to do.
  changes bigint not null default 1,
  synced_changes bigint not null default 0,
  lease_id uuid,
  lease_until timestamptz,
  next_check_at timestamptz not null default now(),
  verify_at timestamptz not null default now(),
  fingerprint text,
  held_since timestamptz,
  -- False until the first sync has gone all the way through.
  settled boolean not null default false,
  failures int not null default 0,
  last_error text,
  problems text,
  -- When a warning was put on the Google calendar. Cleared once syncing works again.
  alerted_at timestamptz,

  subscription_id text,
  subscription_expires_at timestamptz,

  progress_done int,
  progress_total int,
  copied int not null default 0,
  duplicates int not null default 0,
  checked_at timestamptz,
  changed_at timestamptz,
  created_at timestamptz not null default now(),
  unique (user_id, identity)
);
create index sources_due on sources (next_check_at) where state = 'active';

-- Which copies exist. Ids, hashes and times only: no titles, no notes, no guests.
create table links (
  source_id uuid not null references sources on delete cascade,
  id text not null,
  series text not null,
  hash text not null,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  primary key (source_id, id)
);

-- What changed lately. Titles are encrypted and rows are deleted after 30 days.
create table activity (
  id bigint generated always as identity primary key,
  source_id uuid not null references sources on delete cascade,
  kind text not null,
  title text,
  count int not null default 1,
  starts_at timestamptz,
  moved_from timestamptz,
  all_day boolean not null default false,
  created_at timestamptz not null default now()
);
create index activity_recent on activity (source_id, id desc);

-- Push otomatis untuk semua peristiwa penting: satu kabar dikirim sekali, dan orangnya bisa membisukan kategori tertentu.
create table if not exists finance.push_dedupe (
  user_id text not null,
  id text not null,
  created_at timestamptz not null default now(),
  primary key (user_id, id)
);
create index if not exists idx_push_dedupe_created on finance.push_dedupe(created_at desc);
alter table finance.push_prefs add column if not exists muted jsonb not null default '[]'::jsonb;

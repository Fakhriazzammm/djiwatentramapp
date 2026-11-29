-- Reset of a person's finance data. Each reset raises the epoch; a device whose sync snapshot is from an older epoch
-- must drop its local copy instead of uploading it again.
alter table finance.profiles add column if not exists reset_epoch integer not null default 0;
alter table finance.profiles add column if not exists reset_at timestamptz;

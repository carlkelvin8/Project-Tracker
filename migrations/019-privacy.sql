/* What was erased because the person asked, under the Data Privacy Act. There are no names or addresses here, only what it
   takes to erase the same again when a backup is restored: a fingerprint of each email address, and which contact records.
   Only the server reads this, and no backup that is restored takes a line away. */
create table erasures (
  ref text primary key, at timestamptz not null default now(), by_name text not null default '',
  emails text[] not null default '{}', contacts jsonb not null default '[]', places integer not null default 0, reference text not null default ''
);
alter table erasures enable row level security;

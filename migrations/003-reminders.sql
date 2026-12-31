/* What people were reminded of, so that nobody hears the same thing twice. When a date moves, that is a new one. */
create table reminders (
  kind text not null, record_id text not null, field text not null, day date not null,
  before integer not null, /* How many days before that day */
  at timestamptz not null default now(),
  primary key (kind, record_id, field, day, before)
);

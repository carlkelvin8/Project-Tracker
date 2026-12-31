/* What has to be ready before the first day of operations */
create table readiness (like base including all,
  title text not null, topic text not null, owner_id integer references users(id), backup_id integer references users(id), due date,
  status text not null default 'todo' check (status in ('todo', 'doing', 'blocked', 'review', 'done', 'skipped')),
  blocker text not null default '', proof boolean not null default false, link text not null default '', about text not null default ''
);
select protect('readiness', 'readiness', 'title', moves => 'status');

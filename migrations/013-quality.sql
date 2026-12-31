/* What is tested, what came of it, what is broken, and what went to production, on whose word. */

create table cases (like base including all,
  title text not null, project_id text references projects(id) deferrable, product_id integer references products(id) deferrable,
  type text not null default 'function', weight text not null default 'medium', regression boolean not null default false,
  status text not null default 'active' check (status in ('active', 'retired')), owner_id integer references users(id),
  steps text[] not null default '{}', expected text not null default ''
);
create table releases (like base including all,
  title text not null, project_id text references projects(id) deferrable, product_id integer references products(id) deferrable,
  build text not null, risk text not null default 'normal' check (risk in ('normal', 'critical')),
  status text not null default 'planned' check (status in ('planned', 'testing', 'verified', 'approved', 'deployed', 'rolledback', 'cancelled')),
  planned_on date, owner_id integer references users(id), notes text[] not null default '{}', rollback text not null default '',
  signed_by integer references users(id), approved_by integer references users(id), deployed_on date
);
create table runs (like base including all,
  title text not null, project_id text references projects(id) deferrable, product_id integer references products(id) deferrable,
  release_id integer references releases(id) deferrable, type text not null default 'regression',
  how text not null default 'manual' check (how in ('manual', 'automated', 'ai')), ran_on date, tester_id integer references users(id),
  build text not null default '', environment text not null default 'staging', results jsonb not null default '[]',
  passed integer not null default 0, failed integer not null default 0, skipped integer not null default 0,
  result text not null default 'open' check (result in ('open', 'passed', 'failed')),
  accepted_by text not null default '', link text not null default '', about text not null default ''
);
create index runs_release on runs(release_id);
create table bugs (like base including all,
  title text not null, project_id text references projects(id) deferrable, product_id integer references products(id) deferrable,
  severity text not null default 'medium' check (severity in ('critical', 'high', 'medium', 'low')),
  status text not null default 'new' check (status in ('new', 'confirmed', 'fixing', 'fixed', 'closed', 'rejected')),
  assignee_id integer references users(id), reporter_id integer references users(id),
  found_in text not null default '', fixed_in text not null default '', environment text not null default 'staging',
  run_id integer references runs(id) deferrable, case_id integer references cases(id) deferrable,
  steps text[] not null default '{}', expected text not null default '', actual text not null default ''
);
create index bugs_open on bugs(status);

select protect('cases', 'quality', 'title', project => 'project_id');
select protect('releases', 'quality', 'title', project => 'project_id', moves => 'status', approved => 'verified,approved');
select protect('runs', 'quality', 'title', project => 'project_id');
select protect('bugs', 'quality', 'title', own => 'reporter_id', project => 'project_id', moves => 'status', approved => 'rejected');

/* Whoever is to fix a bug, or ran a test, changes it. */
create policy assignee on bugs for update to tracker_app using (assignee_id = (select me()) and (project_id is null or project_id = any ((select my_projects())::text[])))
  with check (project_id is null or project_id = any ((select my_projects())::text[]));
create policy tester on runs for update to tracker_app using (tester_id = (select me()) and (project_id is null or project_id = any ((select my_projects())::text[])))
  with check (project_id is null or project_id = any ((select my_projects())::text[]));

/* What belongs to a deleted project is out of sight until the project is back. */
create policy live on cases as restrictive for select to tracker_app using (project_id is null or exists (select 1 from projects p where p.id = project_id and p.deleted_at is null));
create policy live on releases as restrictive for select to tracker_app using (project_id is null or exists (select 1 from projects p where p.id = project_id and p.deleted_at is null));
create policy live on runs as restrictive for select to tracker_app using (project_id is null or exists (select 1 from projects p where p.id = project_id and p.deleted_at is null));
create policy live on bugs as restrictive for select to tracker_app using (project_id is null or exists (select 1 from projects p where p.id = project_id and p.deleted_at is null));

/* A release goes forward one step at a time, whatever the code that asks does. A critical one is approved by the CEO or the CTO.
   What was signed off stays as it was, unless it goes back to testing. Restoring a backup puts releases back as they were. */
create function keep_release() returns trigger language plpgsql set search_path from current as $$
begin
  if quiet() then return new; end if;
  if (tg_op = 'INSERT' and new.status <> 'planned') or (tg_op = 'UPDATE' and new.status is distinct from old.status
    and (new.status, old.status) not in (('testing', 'planned'), ('testing', 'verified'), ('testing', 'approved'), ('verified', 'testing'), ('approved', 'verified'),
      ('deployed', 'approved'), ('rolledback', 'deployed'), ('cancelled', 'planned'), ('cancelled', 'testing'), ('cancelled', 'verified'), ('cancelled', 'approved')))
  then raise exception 'A release goes one step at a time.' using errcode = '42501'; end if;
  if tg_op = 'UPDATE' and old.status in ('verified', 'approved', 'deployed', 'rolledback') and new.status <> 'testing'
    and (new.risk, new.build, new.project_id, new.product_id, new.notes, new.rollback) is distinct from (old.risk, old.build, old.project_id, old.product_id, old.notes, old.rollback)
  then raise exception 'That release was signed off, so it stays as it was.' using errcode = '42501'; end if;
  if tg_op = 'UPDATE' and new.status = 'approved' and old.status <> 'approved' and new.risk = 'critical'
    and not exists (select 1 from holds where user_id = me() and position in ('ceo', 'cto'))
  then raise exception 'Only the CEO or the CTO approves a critical release.' using errcode = '42501'; end if;
  return new;
end $$;
create trigger in_order before insert or update on releases for each row execute function keep_release();

/* The test runs behind a signed off release stay as they were. */
create function keep_run() returns trigger language plpgsql security definer set search_path from current as $$
begin
  if not quiet() and exists (select 1 from releases where id in (new.release_id, case when tg_op = 'UPDATE' then old.release_id end) and status in ('verified', 'approved', 'deployed', 'rolledback'))
  then raise exception 'That release was signed off, so its test runs do not change.' using errcode = '42501'; end if;
  return new;
end $$;
create trigger settled before insert or update on runs for each row execute function keep_run();

/* Keys with which a build machine sends test results, and can do nothing else. Only the server reads this table, and only a
   hash of each key is kept. They are not in backups: after moving to a new database, make new ones. */
create table ci_keys (
  id integer generated by default as identity primary key, name text not null, hash text not null unique,
  project_id text, product_id integer, created_by integer not null, created_at timestamptz not null default now(),
  used_at timestamptz, revoked_at timestamptz
);
alter table ci_keys enable row level security;

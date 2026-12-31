/* Help for clients: what they report and how fast it is answered and solved, the agreements about that, the page on which a
   client follows it, and who may reach production systems, until when. */

create table agreements (like base including all,
  title text not null, company_id integer not null references companies(id) deferrable, product_id integer references products(id) deferrable, project_id text references projects(id) deferrable,
  monthly bigint not null default 0, start_on date, end_on date, renews text not null default 'ask' check (renews in ('auto', 'ask')),
  status text not null default 'draft' check (status in ('draft', 'waiting', 'active', 'ended')),
  owner_id integer references users(id), urgent_hours integer, high_hours integer, normal_hours integer, low_hours integer,
  included text[] not null default '{}', about text not null default ''
);
create table tickets (like base including all,
  title text not null, company_id integer references companies(id) deferrable, agreement_id integer references agreements(id) deferrable,
  product_id integer references products(id) deferrable, project_id text references projects(id) deferrable,
  from_name text not null default '', from_email text not null default '', from_phone text not null default '',
  channel text not null default 'phone' check (channel in ('portal', 'email', 'phone', 'chat', 'meeting', 'us')),
  priority text not null default 'normal' check (priority in ('urgent', 'high', 'normal', 'low')),
  status text not null default 'new' check (status in ('new', 'acknowledged', 'reproducing', 'troubleshooting', 'escalated', 'resolved', 'verified', 'told', 'closed', 'cancelled')),
  assignee_id integer references users(id), developer_id integer references users(id), bug_id integer references bugs(id) deferrable,
  about text not null default '', reproduced text not null default '', steps text[] not null default '{}', found text not null default '', resolution text not null default '',
  only_us boolean not null default false,
  answer_by timestamptz, solve_by timestamptz, answered_at timestamptz, solved_at timestamptz, told_at timestamptz, closed_at timestamptz,
  score integer check (score between 1 and 5), score_words text not null default ''
);
create index tickets_open on tickets(status);
create index tickets_company on tickets(company_id);
create table grants (like base including all,
  title text not null, person_id integer not null references users(id), level text not null default 'read' check (level in ('read', 'write', 'admin')),
  project_id text references projects(id) deferrable, ticket_id integer references tickets(id) deferrable, reason text not null,
  expires_on date not null, status text not null default 'asked' check (status in ('asked', 'approved', 'refused', 'ended')),
  approved_by integer references users(id), ended_on date, ended_by integer references users(id)
);
create index grants_status on grants(status);

select protect('agreements', 'support', 'title', project => 'project_id', moves => 'status', approved => 'active');
select protect('tickets', 'support', 'title', project => 'project_id', moves => 'status');
select protect('grants', 'access', 'title', own => 'person_id', project => 'project_id', moves => 'status', approved => 'approved');

/* What belongs to a deleted project is out of sight until the project is back. */
create policy live on agreements as restrictive for select to tracker_app using (project_id is null or exists (select 1 from projects p where p.id = project_id and p.deleted_at is null));
create policy live on tickets as restrictive for select to tracker_app using (project_id is null or exists (select 1 from projects p where p.id = project_id and p.deleted_at is null));

/* The price and the client of an agreement in force stay as approved; only an approver moves its end. */
create function keep_agreement() returns trigger language plpgsql set search_path from current as $$
begin
  if quiet() then return new; end if;
  if tg_op = 'INSERT' and new.status <> 'draft' then raise exception 'An agreement starts as a draft.' using errcode = '42501'; end if;
  if tg_op = 'UPDATE' and old.status = 'active' and new.status = 'active' and ((new.monthly, new.company_id) is distinct from (old.monthly, old.company_id)
    or (new.end_on is distinct from old.end_on and not may('support', 3)))
  then raise exception 'An agreement in force stays as it was approved.' using errcode = '42501'; end if;
  return new;
end $$;
create trigger in_force before insert or update on agreements for each row execute function keep_agreement();

/* Access to production is asked for, approved by someone else, and then stays as it was approved until it ends. */
create function keep_grant() returns trigger language plpgsql set search_path from current as $$
begin
  if quiet() then return new; end if;
  if tg_op = 'INSERT' then
    if new.status <> 'asked' or new.approved_by is not null then raise exception 'Access is asked for first.' using errcode = '42501'; end if;
    return new;
  end if;
  if new.status is distinct from old.status and (new.status, old.status) not in (('approved', 'asked'), ('refused', 'asked'), ('ended', 'asked'), ('ended', 'approved'))
  then raise exception 'That access is over. Ask again.' using errcode = '42501'; end if;
  if new.status = 'approved' and old.status = 'asked' and new.person_id = me() then raise exception 'Someone else approves access.' using errcode = '42501'; end if;
  if old.status <> 'asked' and (new.person_id, new.level, new.title, new.expires_on, new.project_id, new.approved_by)
    is distinct from (old.person_id, old.level, old.title, old.expires_on, old.project_id, old.approved_by)
  then raise exception 'Approved access does not change. Ask again.' using errcode = '42501'; end if;
  return new;
end $$;
create trigger as_approved before insert or update on grants for each row execute function keep_grant();

/* A client's own page: the link to it is the key, and only its hash is kept. Only the server reads this table. It is not in
   backups: after restoring one, or moving to a new database, make new links. */
create table portals (
  id integer generated by default as identity primary key, company_id integer not null, hash text not null unique, name text not null default '',
  created_by integer not null, created_at timestamptz not null default now(), used_at timestamptz, revoked_at timestamptz
);
alter table portals enable row level security;

/* The log keeps who did something without being signed in, by name: a client on their page, or a build machine. The rest is
   as in 009-office.sql. */
create or replace function keep_audit() returns trigger language plpgsql security definer set search_path from current as $$
declare
  was jsonb := case when tg_op = 'INSERT' then '{}' else to_jsonb(old) end;
  is_now jsonb := case when tg_op = 'DELETE' then '{}' else to_jsonb(new) end;
  either jsonb := was || is_now;
  changes jsonb;
  what text := case when tg_op = 'INSERT' then 'added' when tg_op = 'DELETE' then 'removed'
    when was->>'deleted_at' is null and is_now->>'deleted_at' is not null then 'deleted'
    when was->>'deleted_at' is not null and is_now->>'deleted_at' is null then 'restored' else 'changed' end;
begin
  if quiet() then return null; end if;
  select coalesce(jsonb_object_agg(key, jsonb_build_array(brief(key, was->key), brief(key, is_now->key))), '{}') into changes
    from jsonb_object_keys(either) as key
    where was->key is distinct from is_now->key and key not in ('id', 'version', 'rev', 'added', 'created_at', 'created_by', 'updated_at', 'deleted_at')
      and not (tg_op = 'INSERT' and is_now->key in ('null', '""', '[]', '{}', 'false', '0'));
  if what = 'changed' and changes = '{}' then return null; end if;
  insert into audit (user_id, by_name, area, kind, record_id, title, project_id, what, changes) values (
    me(), case when me() is null then coalesce(current_setting('tracker.by', true), '') else '' end,
    case when 'true' in (was->>'closed', is_now->>'closed') then 'closed' else tg_argv[0] end, tg_table_name,
    coalesce(either->>'id', either->>'key', either->>'user_id', either->>'position', ''), coalesce(either->>(tg_argv[1]), ''),
    case when tg_table_name = 'projects' then either->>'id' else either->>'project_id' end, what, changes);
  return null;
end $$;

/* QA checks fixes before clients hear of them, so they take part in tickets, unless an admin chose otherwise. */
update rights set level = 2 where position = 'qa' and area = 'support' and level = 1;

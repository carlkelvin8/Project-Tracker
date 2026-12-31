/* What people and whole departments report, by day and by week. */

/* The department someone reports in: the one they lead, or that of the first of their positions */
create function department_of(person integer) returns integer language sql stable security definer set search_path from current as $$
  select coalesce((select min(id) from departments where head_id = person and deleted_at is null),
    (select p.department_id from holds h join positions p on p.key = h.position join departments d on d.id = p.department_id and d.deleted_at is null
      where h.user_id = person order by p.place limit 1))
$$;

create table reports (like base including all,
  title text not null, every text not null check (every in ('day', 'week')), day date not null, /* A week goes by its Monday. */
  owner_id integer not null references users(id), department_id integer references departments(id) deferrable,
  whole boolean not null default false, /* About all of the department, by whoever leads it */
  status text not null default 'draft' check (status in ('draft', 'waiting', 'back', 'approved')), sent_at timestamptz,
  done text[] not null default '{}', doing text[] not null default '{}', todo text[] not null default '{}',
  wins text[] not null default '{}', issues text[] not null default '{}', next text[] not null default '{}',
  numbers jsonb not null default '[]', /* Typed in, as [{ name, value, goal }] */
  counted jsonb not null default '{}' /* What the tracker counted when it was sent */
);
create unique index reports_once on reports(owner_id, every, day, (case when whole then department_id else 0 end)) where deleted_at is null;
create index reports_day on reports(day);

select protect('reports', 'reports', 'title', own => 'owner_id', moves => 'status');
/* Whoever leads a department sees what comes from it, and can approve it. */
create policy led on reports for select to tracker_app using (department_id = any ((select my_departments())::integer[]));
create policy looks on reports for update to tracker_app
  using (department_id = any ((select my_departments())::integer[])) with check (department_id = any ((select my_departments())::integer[]));
/* What was never sent is only for whoever writes it, and the log starts when it is sent. */
create policy sent on reports as restrictive for select to tracker_app using (status <> 'draft' or owner_id = (select me()));
drop trigger audited on reports;
create trigger audited after update on reports for each row when (old.status <> 'draft' or new.status <> 'draft') execute function keep_audit('reports', 'title');

/* Others can approve a report or send it back, but not change what it says. */
create function keep_report() returns trigger language plpgsql set search_path from current as $$
declare besides text[] := array['status', 'version', 'updated_at', 'deleted_at'];
begin
  if quiet() or me() is null then return new; end if;
  if new.owner_id <> me() and (tg_op = 'INSERT' or (to_jsonb(new) - besides) is distinct from (to_jsonb(old) - besides)) then
    raise exception 'Only whoever wrote a report can change it.' using errcode = '42501';
  end if;
  if new.status = 'approved' and (tg_op = 'INSERT' or old.status <> 'approved') and not (may('reports', 3) or coalesce(new.department_id = any (my_departments()), false)) then
    raise exception 'Only someone who can approve here can do that.' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger kept before insert or update on reports for each row execute function keep_report();

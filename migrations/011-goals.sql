/* Goals for a year or a quarter, and what was noted about them along the way. */
create table goals (like base including all,
  title text not null, category text not null default 'clients', year integer not null,
  quarter text not null default '' check (quarter in ('', '1', '2', '3', '4')), due date,
  owner_id integer references users(id), department_id integer references departments(id) deferrable,
  measure text not null default '', /* What the tracker counts it from. Without one, it is typed in. */
  unit text not null default 'number' check (unit in ('number', 'money', 'percent')),
  start_value jsonb, target jsonb, /* As { n, unit }. Pesos are whole centavos. */
  about text not null default '', status text not null default 'open' check (status in ('open', 'met', 'missed', 'dropped')),
  money boolean not null default false /* Counted in pesos, which not everyone may see */
);
create index goals_year on goals(year, quarter);
create table checkins (like base including all,
  title text not null, goal_id integer not null references goals(id) deferrable, day date not null, value jsonb, note text not null default '',
  owner_id integer references users(id), goal_owner_id integer references users(id), money boolean not null default false
);
create index checkins_goal on checkins(goal_id, day);

select protect('goals', 'goals', 'title', moves => 'status');
select protect('checkins', 'goals', 'title', own => 'owner_id');
/* A goal in pesos is for those who set goals, for finance, and for whoever answers for it. */
create policy money on goals as restrictive for select to tracker_app
  using (not money or (select may('goals', 2)) or (select may('finance', 1)) or owner_id = (select me()));
create policy money on checkins as restrictive for select to tracker_app
  using (not money or (select may('goals', 2)) or (select may('finance', 1)) or owner_id = (select me()) or goal_owner_id = (select me()));
/* How a goal is going is noted by whoever answers for it, or by those who set goals. */
create policy answers on checkins as restrictive for insert to tracker_app
  with check ((select may('goals', 2)) or exists (select 1 from goals g where g.id = goal_id and g.owner_id = (select me())));
create policy answered on checkins as restrictive for update to tracker_app
  using ((select may('goals', 2)) or exists (select 1 from goals g where g.id = goal_id and g.owner_id = (select me())))
  with check ((select may('goals', 2)) or exists (select 1 from goals g where g.id = goal_id and g.owner_id = (select me())));

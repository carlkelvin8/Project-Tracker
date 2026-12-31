/* Who runs each project and what happens when things go wrong, what it owes the client, what could go wrong, what is
   written down about it, and what has to be kept up after. And what a task waits for. */
alter table tasks add column needs text not null default '[]'; /* The ids of tasks of the same project, as JSON */

create table plans (like base including all,
  title text not null, project_id text not null references projects(id) deferrable,
  manager_id integer references users(id), developer_id integer references users(id), backup_id integer references users(id),
  contingency text not null default '', contract text not null default '', checks text[] not null default '{}', about text not null default '',
  company_id integer references companies(id) deferrable, deal_id integer references deals(id) deferrable, product_id integer references products(id) deferrable
);
create index plans_project on plans(project_id);
create table deliverables (like base including all,
  title text not null, plan_id integer not null references plans(id) deferrable, project_id text references projects(id) deferrable,
  status text not null default 'planned' check (status in ('planned', 'doing', 'delivered', 'accepted', 'dropped')),
  due date, owner_id integer references users(id), done_when text not null default '', about text not null default '',
  delivered_on date, accepted_on date, accepted_by text not null default ''
);
create index deliverables_plan on deliverables(plan_id);
create table risks (like base including all,
  title text not null, plan_id integer not null references plans(id) deferrable, project_id text references projects(id) deferrable,
  status text not null default 'open' check (status in ('open', 'happened', 'closed')),
  likelihood text not null default 'medium', impact text not null default 'medium', owner_id integer references users(id), review date,
  prevent text not null default '', fallback text not null default ''
);
create index risks_plan on risks(plan_id);
create table documents (like base including all,
  title text not null, plan_id integer not null references plans(id) deferrable, project_id text references projects(id) deferrable,
  type text not null default 'technical', link text not null default '', about text not null default ''
);
create index documents_plan on documents(plan_id);
create table upkeep (like base including all,
  title text not null, plan_id integer not null references plans(id) deferrable, project_id text references projects(id) deferrable,
  status text not null default 'active' check (status in ('active', 'ended')),
  every text not null default 'month' check (every in ('week', 'month', 'quarter', 'year')), next date, owner_id integer references users(id),
  last_done date, about text not null default ''
);
create index upkeep_plan on upkeep(plan_id);

select protect('plans', 'delivery', 'title', project => 'project_id');
select protect(t, 'delivery', 'title', project => 'project_id', moves => 'status') from unnest(array['deliverables', 'risks', 'upkeep']) t;
select protect('documents', 'delivery', 'title', project => 'project_id');

/* The project manager changes their plan, and whoever sees to a piece of it changes that piece. */
create policy manager on plans for update to tracker_app using (manager_id = (select me()) and project_id = any ((select my_projects())::text[]))
  with check (manager_id is not null and project_id = any ((select my_projects())::text[]));
create policy owner on deliverables for update to tracker_app using (owner_id = (select me()) and project_id = any ((select my_projects())::text[]))
  with check (project_id = any ((select my_projects())::text[]));
create policy owner on risks for update to tracker_app using (owner_id = (select me()) and project_id = any ((select my_projects())::text[]))
  with check (project_id = any ((select my_projects())::text[]));
create policy owner on upkeep for update to tracker_app using (owner_id = (select me()) and project_id = any ((select my_projects())::text[]))
  with check (project_id = any ((select my_projects())::text[]));

/* What belongs to a deleted project is out of sight until the project is back. */
create policy live on plans as restrictive for select to tracker_app using (exists (select 1 from projects p where p.id = project_id and p.deleted_at is null));
create policy live on deliverables as restrictive for select to tracker_app using (exists (select 1 from projects p where p.id = project_id and p.deleted_at is null));
create policy live on risks as restrictive for select to tracker_app using (exists (select 1 from projects p where p.id = project_id and p.deleted_at is null));
create policy live on documents as restrictive for select to tracker_app using (exists (select 1 from projects p where p.id = project_id and p.deleted_at is null));
create policy live on upkeep as restrictive for select to tracker_app using (exists (select 1 from projects p where p.id = project_id and p.deleted_at is null));

/* The products: from an idea, through research and an approval, to what is sold */
create table products (like base including all,
  name text not null,
  status text not null default 'proposed' check (status in ('proposed', 'researching', 'validating', 'waiting', 'approved', 'building', 'launched', 'paused', 'dropped')),
  rank integer, horizon text not null default 'later', owner_id integer references users(id), backup_id integer references users(id), launch_on date,
  market text not null default '', problem text not null default '', offer text not null default '',
  rules text not null default '', rules_met boolean not null default false, rules_by text not null default ''
);
/* What was learned about it: research, interviews, trials */
create table studies (like base including all,
  title text not null, product_id integer not null references products(id) deferrable, kind text not null, held_on date,
  owner_id integer references users(id), asked integer, verdict text not null default '', found text not null default '', link text not null default ''
);
create index studies_product on studies(product_id);
create table milestones (like base including all,
  title text not null, product_id integer references products(id) deferrable, project_id text references projects(id) deferrable, due date,
  owner_id integer references users(id), status text not null default 'planned' check (status in ('planned', 'doing', 'done', 'dropped')), about text not null default ''
);
create index milestones_product on milestones(product_id);
create index milestones_project on milestones(project_id);
create table features (like base including all,
  title text not null, product_id integer not null references products(id) deferrable, kind text not null, weight text not null, first boolean not null default false,
  status text not null default 'idea' check (status in ('idea', 'ready', 'building', 'testing', 'done', 'dropped')),
  owner_id integer references users(id), milestone_id integer references milestones(id) deferrable, size text not null default '',
  about text not null default '', accept text[] not null default '{}'
);
create index features_product on features(product_id);
create table offers (like base including all,
  name text not null, product_id integer not null references products(id) deferrable, price bigint not null, per text not null, setup bigint,
  status text not null default 'draft' check (status in ('draft', 'waiting', 'approved', 'retired')), includes text[] not null default '{}', about text not null default ''
);
create index offers_product on offers(product_id);
create table launches (like base including all,
  title text not null, product_id integer not null references products(id) deferrable, owner_id integer references users(id), due date,
  status text not null default 'todo' check (status in ('todo', 'doing', 'done', 'skipped')), about text not null default ''
);
create index launches_product on launches(product_id);

select protect('products', 'products', 'name', moves => 'status', approved => 'approved,building,launched');
select protect('studies', 'products', 'title');
select protect('milestones', 'delivery', 'title', project => 'project_id', moves => 'status');
select protect('features', 'products', 'title', moves => 'status');
select protect('offers', 'products', 'name', moves => 'status', approved => 'approved');
select protect('launches', 'products', 'title', moves => 'status');

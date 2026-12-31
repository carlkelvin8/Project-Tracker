/* Businesses, the people there, what we try to sell them, and everything that was said */
create table markets (like base including all, name text not null, rank integer, about text not null default '');
create table companies (like base including all,
  name text not null, market_id integer references markets(id) deferrable, status text not null default 'prospect' check (status in ('prospect', 'client', 'past', 'unfit')),
  owner_id integer references users(id), size text not null default '', city text not null default '', country text not null default '',
  website text not null default '', phone text not null default '', email text not null default '', address text not null default '', about text not null default '',
  legal_name text not null default '', tin text not null default '', bill_to text not null default '', origin text not null default ''
);
create index companies_name on companies(lower(name));
create table contacts (like base including all,
  name text not null, company_id integer references companies(id) deferrable, role text not null default '', email text not null default '', phone text not null default '',
  main boolean not null default false, no_email boolean not null default false, origin text not null default '', about text not null default ''
);
create index contacts_company on contacts(company_id);
create index contacts_email on contacts(lower(email));
create table deals (like base including all,
  title text not null, company_id integer not null references companies(id) deferrable, contact_id integer references contacts(id) deferrable, product_id integer references products(id) deferrable,
  status text not null default 'found' check (status in ('found', 'qualified', 'contacted', 'following', 'discovery', 'demo', 'proposal', 'negotiation', 'signing', 'won', 'onboarding', 'done', 'lost')),
  value bigint, monthly bigint, chance integer check (chance between 0 and 100), owner_id integer references users(id),
  source text not null default '', inbound boolean not null default false, referred_by text not null default '',
  next_on date, next_step text not null default '', close_on date, closed_on date, lost_why text not null default '',
  project_id text references projects(id) deferrable, needs text not null default '', about text not null default ''
);
create index deals_company on deals(company_id);
create index deals_next on deals(next_on);
create table activities (like base including all,
  what text not null, kind text not null, inbound boolean not null default false, at timestamptz not null, result text not null default '', said text not null default '',
  company_id integer references companies(id) deferrable, contact_id integer references contacts(id) deferrable, deal_id integer references deals(id) deferrable, owner_id integer references users(id),
  next_on date, next_step text not null default ''
);
create index activities_company on activities(company_id);
create index activities_deal on activities(deal_id);
create index activities_at on activities(at);

select protect('markets', 'sales', 'name');
select protect('companies', 'sales', 'name', moves => 'status');
select protect('contacts', 'sales', 'name');
select protect('deals', 'sales', 'title', moves => 'status');
select protect('activities', 'sales', 'what');

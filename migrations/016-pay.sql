/* Profit sharing and commissions. The rules for sharing, approved by two executives. Share-outs of what a project
   brought in, person by person. What is owed and paid, and the written agreements without which nothing is paid.
   Money is in whole centavos. */

/* The shares of a plan: a percent for each pool, adding up to 100. */
create function shares_ok(shares jsonb) returns boolean language sql immutable as $$
  select case when jsonb_typeof(shares) <> 'object' then false else
    not exists (select 1 from jsonb_each(shares) x where x.key not in ('developers', 'management', 'qa', 'support', 'marketing', 'company')
      or case when jsonb_typeof(x.value) <> 'number' then true else x.value::text::numeric not between 0 and 100 end)
    and (select coalesce(sum(case when jsonb_typeof(value) = 'number' then value::text::numeric else 0 end), 0) from jsonb_each(shares)) = 100 end
$$;

create table pay_plans (like base including all,
  title text not null, basis text not null default 'net' check (basis in ('net', 'gross')),
  commission numeric(5,2) not null default 0 check (commission between 0 and 100), commission_on text not null default 'gross' check (commission_on in ('gross', 'net')),
  shares jsonb not null default '{"company": 100}' check (shares_ok(shares)),
  payout_days integer not null default 15 check (payout_days between 0 and 365),
  status text not null default 'draft' check (status in ('draft', 'waiting', 'approved', 'retired')), about text not null default ''
);
create table pay_runs (like base including all,
  title text not null default '', project_id text not null references projects(id) deferrable,
  plan_id integer not null references pay_plans(id) deferrable, up_to date not null, pay_on date,
  status text not null default 'draft' check (status in ('draft', 'waiting', 'approved', 'paid', 'cancelled')),
  revenue bigint not null default 0, expenses bigint not null default 0, commission bigint not null default 0, base bigint not null default 0, kept bigint not null default 0,
  breakdown jsonb not null default '[]', payment_ids integer[] not null default '{}', expense_ids integer[] not null default '{}', payee_ids integer[] not null default '{}',
  approved_by integer references users(id), about text not null default ''
);
create index pay_runs_project on pay_runs(project_id);
create table pay_people (like base including all,
  title text not null default '', run_id integer not null references pay_runs(id) deferrable, user_id integer not null references users(id),
  pool text not null default 'developers' check (pool in ('commission', 'developers', 'management', 'qa', 'support', 'marketing')),
  weight integer not null default 1 check (weight between 1 and 1000000), amount bigint not null default 0 check (amount >= 0), note text not null default ''
);
create unique index pay_people_once on pay_people(run_id, user_id, pool) where deleted_at is null;
create table pay_payouts (like base including all,
  title text not null, run_id integer not null references pay_runs(id) deferrable, user_id integer not null references users(id),
  amount bigint not null check (amount > 0), due_on date not null, status text not null default 'due' check (status in ('due', 'paid', 'cancelled')),
  account_id integer references accounts(id) deferrable, paid_on date, expense_id integer references expenses(id) deferrable
);
create unique index pay_payouts_once on pay_payouts(run_id, user_id) where status <> 'cancelled' and deleted_at is null;
create table pay_agreements (like base including all,
  title text not null, user_id integer not null references users(id), signed_on date, ends_on date,
  status text not null default 'draft' check (status in ('draft', 'signed', 'ended')), about text not null default ''
);
alter table expenses add column payout_id integer references pay_payouts(id) deferrable;
create unique index expenses_payout_once on expenses(payout_id) where payout_id is not null and status = 'paid' and deleted_at is null;

select protect('pay_plans', 'pay', 'title', moves => 'status', approved => 'approved,retired');
select protect('pay_runs', 'pay', 'title', moves => 'status');
select protect('pay_people', 'pay', 'title');
select protect('pay_agreements', 'pay', 'title', moves => 'status', approved => 'signed,ended');
/* Payouts are made only when a share-out is approved, so nobody can add one by hand. */
alter table pay_payouts enable row level security;
create policy see on pay_payouts for select to tracker_app using ((select may('pay', 1)) or user_id = (select me()));
create policy change on pay_payouts for update to tracker_app using ((select may('pay', 3))) with check ((select may('pay', 3)));
grant select, update on pay_payouts to tracker_app;
alter table pay_payouts add foreign key (created_by) references users(id);
create trigger audited after insert or update or delete on pay_payouts for each row execute function keep_audit('pay', 'title');
create trigger moved after insert or update of status on pay_payouts for each row execute function keep_move('pay', 'status');

/* Besides those with a right to it: everyone sees the rules in force, and each person their own part of what was approved. */
create policy open on pay_plans for select to tracker_app using (status in ('approved', 'retired') and (select me()) is not null);
create policy mine on pay_runs for select to tracker_app using (status in ('approved', 'paid') and (select me()) = any (payee_ids));
create policy mine on pay_people for select to tracker_app
  using (user_id = (select me()) and exists (select 1 from pay_runs r where r.id = run_id and r.status in ('approved', 'paid')));
create policy mine on pay_agreements for select to tracker_app using (user_id = (select me()) and status <> 'draft');

create function keep_plan() returns trigger language plpgsql security definer set search_path from current as $$
begin
  if quiet() then return new; end if;
  if tg_op = 'INSERT' then
    if new.status <> 'draft' then raise exception 'A plan starts as a draft.' using errcode = '42501'; end if;
    return new;
  end if;
  if old.status <> 'draft' and (new.title, new.basis, new.commission, new.commission_on, new.shares, new.payout_days)
    is distinct from (old.title, old.basis, old.commission, old.commission_on, old.shares, old.payout_days)
  then raise exception 'A plan that was sent for approval does not change.' using errcode = '42501'; end if;
  if new.status is distinct from old.status and (old.status, new.status) not in (('draft', 'waiting'), ('waiting', 'approved'), ('waiting', 'draft'), ('approved', 'retired'))
  then raise exception 'That plan cannot change like that.' using errcode = '42501'; end if;
  /* Two different people who can approve here. The one doing it now counts as one of them. */
  if new.status = 'approved' and old.status = 'waiting' and (select count(*) from (
      select a.user_id from approvals a where a.kind = 'pay_plans' and a.record_id = new.id and not a.void and a.step = 'Approved' and level_in('pay', a.user_id) >= 3
      union select me() where level_in('pay') >= 3) x) < 2
  then raise exception 'Two executives approve a plan.' using errcode = '42501'; end if;
  if new.deleted_at is distinct from old.deleted_at and old.status <> 'draft' then raise exception 'It is kept as a record.' using errcode = '42501'; end if;
  return new;
end $$;
create trigger as_approved_plan before insert or update on pay_plans for each row execute function keep_plan();

create function keep_share_out() returns trigger language plpgsql security definer set search_path from current as $$
begin
  if quiet() then return new; end if;
  if tg_op = 'INSERT' then
    if new.status <> 'draft' or new.approved_by is not null then raise exception 'A share-out starts as a draft.' using errcode = '42501'; end if;
    return new;
  end if;
  if old.status <> 'draft' and new.status <> 'draft' and (new.project_id, new.plan_id, new.up_to, new.revenue, new.expenses, new.commission, new.base, new.kept, new.breakdown, new.payment_ids, new.expense_ids, new.payee_ids)
    is distinct from (old.project_id, old.plan_id, old.up_to, old.revenue, old.expenses, old.commission, old.base, old.kept, old.breakdown, old.payment_ids, old.expense_ids, old.payee_ids)
  then raise exception 'What was sent for approval does not change.' using errcode = '42501'; end if;
  if new.status is distinct from old.status and (old.status, new.status) not in (('draft', 'waiting'), ('waiting', 'approved'), ('waiting', 'draft'), ('waiting', 'cancelled'),
    ('approved', 'cancelled'), ('approved', 'paid'), ('paid', 'approved'))
  then raise exception 'That share-out cannot change like that.' using errcode = '42501'; end if;

  /* What is asked for and approved is what was collected and spent, counted once, under rules in force. */
  if new.status is distinct from old.status and ((old.status, new.status) in (('draft', 'waiting'), ('waiting', 'approved'))) then
    if not exists (select 1 from pay_plans p where p.id = new.plan_id and p.status = 'approved' and p.deleted_at is null)
    then raise exception 'The rules it uses are not approved.' using errcode = '42501'; end if;
    if new.revenue <> coalesce((select sum(p.amount) from payments p where p.id = any (new.payment_ids) and p.project_id = new.project_id and p.status = 'received' and p.deleted_at is null), 0)
      or new.expenses <> coalesce((select sum(e.amount) from expenses e where e.id = any (new.expense_ids) and e.project_id = new.project_id and e.status = 'paid' and e.category <> 'share' and e.deleted_at is null), 0)
    then raise exception 'The money changed since it was counted.' using errcode = '42501'; end if;
    perform pg_advisory_xact_lock(hashtext('pay_runs'));
    if exists (select 1 from pay_runs r where r.id <> new.id and r.status in ('waiting', 'approved', 'paid') and r.deleted_at is null and (r.payment_ids && new.payment_ids or r.expense_ids && new.expense_ids))
    then raise exception 'Some of that money is in another share-out already.' using errcode = '42501'; end if;
    if (select coalesce(sum(amount), 0) from pay_people where run_id = new.id and deleted_at is null) > greatest(new.revenue, 0)
    then raise exception 'Nobody gets more than what came in.' using errcode = '42501'; end if;
  end if;
  if old.status = 'waiting' and new.status = 'approved' and (not may('pay', 3) or new.approved_by is distinct from me())
  then raise exception 'Only someone who can approve here can do that.' using errcode = '42501'; end if;
  if new.status = 'cancelled' and old.status <> 'cancelled' then
    if not may('pay', 3) then raise exception 'Only someone who can approve here can do that.' using errcode = '42501'; end if;
    if exists (select 1 from pay_payouts p where p.run_id = new.id and p.status = 'paid') then raise exception 'Some of it was paid already.' using errcode = '42501'; end if;
  end if;
  if new.status = 'paid' and old.status <> 'paid' and exists (select 1 from pay_payouts p where p.run_id = new.id and p.status = 'due')
  then raise exception 'Not all of it is paid.' using errcode = '42501'; end if;
  if old.status = 'paid' and new.status = 'approved' and not exists (select 1 from pay_payouts p where p.run_id = new.id and p.status = 'due')
  then raise exception 'All of it is paid.' using errcode = '42501'; end if;
  if new.deleted_at is distinct from old.deleted_at and old.status <> 'draft' then raise exception 'It is kept as a record.' using errcode = '42501'; end if;
  return new;
end $$;
create trigger as_approved_run before insert or update on pay_runs for each row execute function keep_share_out();

/* Who gets what stays as it was once it is sent for approval. */
create function keep_part() returns trigger language plpgsql security definer set search_path from current as $$
begin
  if quiet() then return new; end if;
  if (select status from pay_runs where id = new.run_id) <> 'draft' or (tg_op = 'UPDATE' and new.run_id <> old.run_id)
  then raise exception 'Who gets what does not change after it was sent for approval.' using errcode = '42501'; end if;
  return new;
end $$;
create trigger as_drafted before insert or update on pay_people for each row execute function keep_part();

/* Approving a share-out makes what is owed to each person. Cancelling it takes back what was not paid. */
create function make_payouts() returns trigger language plpgsql security definer set search_path from current as $$
begin
  if quiet() then return null; end if;
  if old.status = 'waiting' and new.status = 'approved' then
    insert into pay_payouts (title, run_id, user_id, amount, due_on, created_by)
      select left(u.name || ', ' || new.title, 200), new.id, x.user_id, x.amount, coalesce(new.pay_on, company_today() + p.payout_days), me()
      from (select user_id, sum(amount)::bigint as amount from pay_people where run_id = new.id and deleted_at is null group by user_id having sum(amount) > 0) x
      join users u on u.id = x.user_id join pay_plans p on p.id = new.plan_id;
  elsif new.status = 'cancelled' and old.status <> 'cancelled' then
    update pay_payouts set status = 'cancelled', version = version + 1, updated_at = now() where run_id = new.id and status = 'due';
  end if;
  return null;
end $$;
create trigger payouts after update of status on pay_runs for each row execute function make_payouts();

/* A payout is paid from an expense of the same amount, to someone with a signed agreement that covers the money. */
create function keep_payout() returns trigger language plpgsql security definer set search_path from current as $$
begin
  if quiet() then return new; end if;
  if (new.run_id, new.user_id, new.amount, new.title) is distinct from (old.run_id, old.user_id, old.amount, old.title)
  then raise exception 'What was approved does not change.' using errcode = '42501'; end if;
  if new.deleted_at is distinct from old.deleted_at then raise exception 'It is kept as a record.' using errcode = '42501'; end if;
  if new.status = old.status then
    if old.status <> 'due' and (new.paid_on, new.account_id, new.expense_id, new.due_on) is distinct from (old.paid_on, old.account_id, old.expense_id, old.due_on)
    then raise exception 'A paid payout does not change.' using errcode = '42501'; end if;
    return new;
  end if;
  if old.status = 'due' and new.status = 'paid' then
    if not exists (select 1 from pay_runs r where r.id = new.run_id and r.status = 'approved') then raise exception 'The share-out is not approved.' using errcode = '42501'; end if;
    if not exists (select 1 from pay_agreements a join pay_runs r on r.id = new.run_id where a.user_id = new.user_id and a.status in ('signed', 'ended') and a.deleted_at is null
        and a.signed_on <= new.paid_on and (a.ends_on is null or a.ends_on >= r.up_to))
    then raise exception 'There is no signed agreement.' using errcode = '42501'; end if;
    if not exists (select 1 from expenses e where e.id = new.expense_id and e.payout_id = new.id and e.status = 'paid' and e.amount = new.amount and e.deleted_at is null)
    then raise exception 'It is paid from an expense of the same amount.' using errcode = '42501'; end if;
  elsif old.status = 'paid' and new.status = 'due' then
    if not exists (select 1 from expenses e where e.id = old.expense_id and e.status = 'reversed') then raise exception 'Reverse the expense first.' using errcode = '42501'; end if;
  elsif not (old.status = 'due' and new.status = 'cancelled' and exists (select 1 from pay_runs r where r.id = new.run_id and r.status = 'cancelled')) then
    raise exception 'That payout cannot change like that.' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger as_approved_payout before update on pay_payouts for each row execute function keep_payout();

/* The share-out is paid when all of it is, and owed again when a payment is reversed. */
create function post_payout() returns trigger language plpgsql security definer set search_path from current as $$
begin
  if quiet() then return null; end if;
  if new.status = 'paid' and old.status <> 'paid' and not exists (select 1 from pay_payouts p where p.run_id = new.run_id and p.status = 'due') then
    update pay_runs set status = 'paid', version = version + 1, updated_at = now() where id = new.run_id and status = 'approved';
  elsif old.status = 'paid' and new.status = 'due' then
    update pay_runs set status = 'approved', version = version + 1, updated_at = now() where id = new.run_id and status = 'paid';
  end if;
  return null;
end $$;
create trigger posted after update of status on pay_payouts for each row execute function post_payout();

create function keep_pay_agreement() returns trigger language plpgsql security definer set search_path from current as $$
begin
  if quiet() then return new; end if;
  if tg_op = 'INSERT' then
    if new.status <> 'draft' then raise exception 'An agreement starts as a draft.' using errcode = '42501'; end if;
    return new;
  end if;
  if old.status <> 'draft' and (new.title, new.user_id, new.signed_on) is distinct from (old.title, old.user_id, old.signed_on)
  then raise exception 'A signed agreement does not change.' using errcode = '42501'; end if;
  if new.status is distinct from old.status then
    if (old.status, new.status) not in (('draft', 'signed'), ('signed', 'ended')) then raise exception 'That agreement cannot change like that.' using errcode = '42501'; end if;
    if new.status = 'signed' then
      if new.user_id = me() then raise exception 'Someone else records your own agreement.' using errcode = '42501'; end if;
      if new.signed_on is null or not exists (select 1 from files f where f.kind = 'pay_agreements' and f.record_id = new.id)
      then raise exception 'A signed agreement has its date and its signed copy.' using errcode = '42501'; end if;
    end if;
  end if;
  if old.status = 'ended' and new.ends_on is distinct from old.ends_on then raise exception 'A signed agreement does not change.' using errcode = '42501'; end if;
  if new.deleted_at is distinct from old.deleted_at and old.status <> 'draft' then raise exception 'It is kept as a record.' using errcode = '42501'; end if;
  return new;
end $$;
create trigger as_signed before insert or update on pay_agreements for each row execute function keep_pay_agreement();

/* An expense is approved before it is paid. A charge of an approved tool or service, at about its price, is paid right
   away, and so is a share of profit that an approved share-out owes. */
create or replace function keep_expense() returns trigger language plpgsql set search_path from current as $$
begin
  if quiet() then return new; end if;
  if tg_op = 'INSERT' and (new.category = 'share' or new.payout_id is not null) then
    if new.category = 'share' and new.status = 'paid' and new.account_id is not null and new.paid_on is not null
      and exists (select 1 from pay_payouts p where p.id = new.payout_id and p.status = 'due' and p.amount = new.amount and p.deleted_at is null)
    then return new; end if;
    raise exception 'A share of profit is paid from its share-out.' using errcode = '42501';
  end if;
  if tg_op = 'UPDATE' and (new.payout_id is distinct from old.payout_id or (new.category = 'share') <> (old.category = 'share'))
  then raise exception 'A share of profit is paid from its share-out.' using errcode = '42501'; end if;
  if tg_op = 'INSERT' then
    if new.status = 'draft' and new.approved_by is null and new.paid_on is null then return new; end if;
    if new.status = 'paid' and new.account_id is not null and new.paid_on is not null
      and exists (select 1 from tools x where x.id = new.tool_id and x.status = 'active' and new.amount <= x.amount * 1.1 and x.deleted_at is null) then return new; end if;
    raise exception 'An expense is approved first.' using errcode = '42501';
  end if;
  if old.status in ('approved', 'paid', 'reversed') and new.status <> 'draft' and (new.amount, new.category, new.project_id, new.tool_id, new.approved_by)
    is distinct from (old.amount, old.category, old.project_id, old.tool_id, old.approved_by)
  then raise exception 'What was approved does not change.' using errcode = '42501'; end if;
  if old.status in ('paid', 'reversed') and (new.account_id, new.paid_on, new.spent_on) is distinct from (old.account_id, old.paid_on, old.spent_on)
  then raise exception 'A paid expense does not change. Reverse it.' using errcode = '42501'; end if;
  if new.deleted_at is distinct from old.deleted_at and old.status in ('approved', 'paid', 'reversed')
  then raise exception 'It is kept as a record.' using errcode = '42501'; end if;
  if new.status is distinct from old.status and (old.status, new.status) not in (('draft', 'waiting'), ('waiting', 'approved'), ('waiting', 'rejected'), ('waiting', 'draft'),
    ('rejected', 'draft'), ('approved', 'paid'), ('approved', 'draft'), ('paid', 'reversed'))
  then raise exception 'That expense cannot change like that.' using errcode = '42501'; end if;
  if new.status = 'paid' and (new.account_id is null or new.paid_on is null) then raise exception 'Say which account paid it, and when.' using errcode = '42501'; end if;
  return new;
end $$;

create or replace function post_expense() returns trigger language plpgsql security definer set search_path from current as $$
begin
  if quiet() then return null; end if;
  if new.status = 'paid' and (tg_op = 'INSERT' or old.status <> 'paid') then
    insert into movements (account_id, on_date, amount, kind, source, source_id, note, by_id) values (new.account_id, new.paid_on, -new.amount, 'expense', 'expenses', new.id, new.title, me());
  elsif tg_op = 'UPDATE' and old.status = 'paid' and new.status = 'reversed' then
    insert into movements (account_id, on_date, amount, kind, source, source_id, note, by_id) values (new.account_id, company_today(), new.amount, 'reversal', 'expenses', new.id, new.title, me());
    /* The share is owed again. */
    if new.payout_id is not null then
      update pay_payouts set status = 'due', paid_on = null, account_id = null, expense_id = null, version = version + 1, updated_at = now() where id = new.payout_id and status = 'paid';
    end if;
  end if;
  return null;
end $$;

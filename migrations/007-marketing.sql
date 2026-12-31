/* What marketing plans, makes and posts. What came of it is counted from the deals. */

/* For states that can only follow certain others, like posted after approved, whoever asks. Arguments: those states, and
   the ones they can follow. */
create function keep_order() returns trigger language plpgsql set search_path from current as $$
begin
  if not quiet() and new.status = any (string_to_array(tg_argv[0], ','))
    and (tg_op = 'INSERT' or (old.status is distinct from new.status and old.status <> all (string_to_array(tg_argv[1], ','))))
  then raise exception 'It has to be approved before that.' using errcode = '42501'; end if;
  return new;
end $$;

create table campaigns (like base including all,
  name text not null, kind text not null, status text not null default 'draft' check (status in ('draft', 'waiting', 'approved', 'done', 'stopped')),
  channels text[] not null default '{}', product_id integer references products(id) deferrable, market_id integer references markets(id) deferrable, owner_id integer references users(id),
  start_on date, end_on date, budget bigint, message text not null default '', audience text not null default '',
  aim_inquiries integer, aim_leads integer, aim_meetings integer, aim_won integer
);
create table content (like base including all,
  title text not null, channel text not null, format text not null,
  status text not null default 'idea' check (status in ('idea', 'writing', 'waiting', 'approved', 'posted', 'dropped')),
  campaign_id integer references campaigns(id) deferrable, product_id integer references products(id) deferrable, owner_id integer references users(id),
  post_at timestamptz, words text not null default '', brief text not null default '', from_id integer references content(id) deferrable,
  posted_at timestamptz, link text not null default '',
  /* As the channel shows them, typed in some days after it was posted */
  reach integer, reactions integer, comments integer, shares integer, clicks integer, counted_on date
);
create index content_campaign on content(campaign_id);
create index content_post_at on content(post_at);
create table workplans (like base including all,
  title text not null, start_on date not null, end_on date not null, owner_id integer references users(id),
  status text not null default 'draft' check (status in ('draft', 'waiting', 'approved', 'done', 'dropped')),
  goal text not null default '', steps text[] not null default '{}',
  aim_posts integer, aim_inquiries integer, aim_leads integer, aim_meetings integer, aim_won integer
);
/* What brought a deal in, beyond the channel it came through */
alter table deals add column campaign_id integer references campaigns(id) deferrable;
create index deals_campaign on deals(campaign_id);

select protect('campaigns', 'marketing', 'name', moves => 'status', approved => 'approved');
select protect('content', 'marketing', 'title', moves => 'status', approved => 'approved');
select protect('workplans', 'marketing', 'title', moves => 'status', approved => 'approved');
create trigger ordered before insert or update of status on content for each row execute function keep_order('posted', 'approved');

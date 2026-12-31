/* Email that goes out from here: from which mailbox, to whom, what came back, and who must not get any more. */

create table mailboxes (like base including all,
  name text not null, address text not null, host text not null, port text not null default '465' check (port in ('465', '587')), login text not null default '',
  role text not null default '', phone text not null default '', owner_id integer references users(id), daily integer not null default 30 check (daily between 1 and 200),
  status text not null default 'new' check (status in ('new', 'ready', 'broken', 'paused')), tested_at timestamptz, problem text not null default '', advice text[] not null default '{}'
);
/* Their passwords, sealed with a key that is not in the database. They have a table of their own that people, backups and
   the activity log never see. */
create table mailbox_keys (mailbox_id integer primary key, sealed text not null, saved_at timestamptz not null default now());
create function mailbox_has_key(box integer) returns boolean language sql stable security definer set search_path from current as $$
  select exists (select 1 from mailbox_keys where mailbox_id = box)
$$;

create table templates (like base including all,
  name text not null, use text not null, product_id integer references products(id) deferrable, market_id integer references markets(id) deferrable, subject text not null default '', body text not null default ''
);
/* What goes along with an email: the company profile, the overview of a product, a price list. The file itself is with the record's files. */
create table brochures (like base including all,
  title text not null, kind text not null, product_id integer references products(id) deferrable, status text not null default 'draft' check (status in ('draft', 'current', 'old')), about text not null default ''
);
create table mailings (like base including all,
  title text not null, status text not null default 'draft' check (status in ('draft', 'waiting', 'running', 'paused', 'done', 'stopped')),
  mailbox_id integer references mailboxes(id) deferrable, campaign_id integer references campaigns(id) deferrable, product_id integer references products(id) deferrable, owner_id integer references users(id),
  start_at timestamptz, attach text[] not null default '{}', attach_to text not null default '2', subject text not null default '', body text not null default '',
  second text not null default '', second_after integer, third text not null default '', third_after integer,
  checked_on date, /* When someone last looked for answers. Follow-ups go out only on that day. */
  problem text not null default ''
);
create table recipients (like base including all,
  name text not null default '', mailing_id integer not null references mailings(id) deferrable, contact_id integer not null references contacts(id) deferrable,
  status text not null default 'waiting' check (status in ('waiting', 'writing', 'answered', 'quiet', 'stopped', 'failed', 'skipped')),
  line text not null default '', sent integer not null default 0, last_at timestamptz, next_at timestamptz, answer text not null default '', reason text not null default ''
);
create unique index recipients_once on recipients(mailing_id, contact_id) where deleted_at is null;
create index recipients_next on recipients(next_at) where status in ('waiting', 'writing');
create table messages (like base including all,
  subject text not null, body text not null default '', kind text not null, n integer,
  status text not null default 'draft' check (status in ('draft', 'waiting', 'planned', 'sending', 'sent', 'answered', 'failed', 'cancelled')),
  mailbox_id integer references mailboxes(id) deferrable, contact_id integer references contacts(id) deferrable, deal_id integer references deals(id) deferrable, template_id integer references templates(id) deferrable,
  mailing_id integer references mailings(id) deferrable, recipient_id integer references recipients(id) deferrable, owner_id integer references users(id),
  to_name text not null default '', to_address text not null default '', attach text[] not null default '{}', needs_ok boolean not null default false,
  send_at timestamptz, sent_at timestamptz, follow_on date, answer text not null default '', answered_at timestamptz, problem text not null default '',
  tries integer not null default 0, token text not null default '', cold boolean not null default true /* They never wrote to us, so it says how to stop. */
);
/* Nobody gets the same email of a campaign twice, whatever goes wrong. */
create unique index messages_once on messages(recipient_id, n) where recipient_id is not null;
create unique index messages_token on messages(token) where token <> '';
create index messages_sent on messages(mailbox_id, sent_at);
create index messages_contact on messages(contact_id);
create index messages_mailing on messages(mailing_id);
create index messages_open on messages(status) where status in ('planned', 'sending');
/* Addresses that get no more email. They stay here for good; someone who can approve can lift one, and has to say why. */
create table suppressions (like base including all,
  address text not null, why text not null, status text not null default 'active' check (status in ('active', 'lifted')), about text not null default ''
);
create unique index suppressions_once on suppressions(lower(address)) where status = 'active' and deleted_at is null;
alter table contacts add column call_name text not null default ''; /* How to address them, like Dr. Santos */

select protect('mailboxes', 'email', 'name');
select protect('templates', 'email', 'name');
select protect('brochures', 'email', 'title', approved => 'current');
select protect('mailings', 'email', 'title', moves => 'status', approved => 'running');
select protect('recipients', 'email', 'name');
select protect('messages', 'email', 'subject', moves => 'status');
select protect('suppressions', 'email', 'address', approved => 'lifted');
create trigger ordered before insert or update of status on mailings for each row execute function keep_order('running', 'waiting,paused');
/* A mailbox speaks for the company, so only someone who can approve can add or change one. */
create policy approver_adds on mailboxes as restrictive for insert to tracker_app with check ((select may('email', 3)));
create policy approver_changes on mailboxes as restrictive for update to tracker_app using ((select may('email', 3)));

/* Before an email is on its way: nobody who asked for none gets one, a campaign has to be approved, and so does what says it
   needs that. This holds for the server too, whatever it was asked to do. */
create function keep_email() returns trigger language plpgsql security definer set search_path from current as $$
begin
  if quiet() or new.status not in ('planned', 'sending') or (tg_op = 'UPDATE' and old.status = new.status) then return new; end if;
  if exists (select 1 from suppressions s where lower(s.address) = lower(new.to_address) and s.status = 'active' and s.deleted_at is null)
    or exists (select 1 from contacts c where c.id = new.contact_id and c.no_email) then
    raise exception 'This address gets no emails from us.' using errcode = '42501';
  end if;
  if new.mailing_id is not null and not exists (select 1 from mailings m where m.id = new.mailing_id and m.status = 'running' and m.deleted_at is null) then
    raise exception 'That campaign is not approved.' using errcode = '42501';
  end if;
  if new.needs_ok and (tg_op = 'INSERT' or old.status in ('draft', 'waiting')) and not may('email', 3) then
    raise exception 'This one needs approval first.' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger kept before insert or update of status on messages for each row execute function keep_email();
/* Whoever asks for no emails is taken out of everything that is still to go to them, at once. */
create function stop_writing() returns trigger language plpgsql security definer set search_path from current as $$
begin
  if quiet() then return null; end if;
  if new.status = 'lifted' then
    update contacts set no_email = false, version = version + 1, updated_at = now() where lower(email) = lower(new.address) and no_email;
    return null;
  end if;
  if new.why <> 'bounced' then
    update contacts set no_email = true, version = version + 1, updated_at = now() where lower(email) = lower(new.address) and not no_email;
  end if;
  update recipients set status = case when new.why = 'bounced' then 'failed' else 'stopped' end, next_at = null, version = version + 1, updated_at = now()
    where status in ('waiting', 'writing') and contact_id in (select id from contacts where lower(email) = lower(new.address));
  update messages set status = 'cancelled', problem = 'They get no more emails from us.', version = version + 1, updated_at = now()
    where status in ('draft', 'waiting', 'planned') and lower(to_address) = lower(new.address);
  return null;
end $$;
create trigger stopped after insert or update of status on suppressions for each row execute function stop_writing();
/* The same when it is noted down on the contact */
create function stop_contact() returns trigger language plpgsql security definer set search_path from current as $$
begin
  if not quiet() and new.no_email and new.email <> '' and (tg_op = 'INSERT' or not old.no_email or lower(old.email) <> lower(new.email)) then
    insert into suppressions (address, why, about, created_by) values (new.email, 'asked', 'Noted on the contact', me())
      on conflict (lower(address)) where status = 'active' and deleted_at is null do nothing;
  end if;
  return null;
end $$;
create trigger stopped after insert or update of no_email, email on contacts for each row execute function stop_contact();

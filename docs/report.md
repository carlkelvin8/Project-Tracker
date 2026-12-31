# Implementation report

Made on 31 December 2026, before the kickoff of 4 January 2027. It says what was there, what was built, how it was tested,
what is still missing, and whether it is ready to use. **Nothing has been deployed yet**: that waits for your approval.

## 1. The system before

A project tracker for one company: projects and tasks with a board, list, calendar, timeline, time tracking, comments, files,
templates and a client report, with two roles (admin and member). Plain HTML, CSS and JavaScript, one Node function, and
Postgres, made to run on Vercel with Supabase. The full audit, with the risks seen and what was done about them, is in
[audit.md](audit.md).

## 2. What was built

Each module is in the menu, has its own rights, and is covered by tests. The order and the reasons are in
[roadmap.md](roadmap.md).

| Module | What it does now | Not included |
| --- | --- | --- |
| 1. Executive dashboard | Money, sales, marketing, projects, products, support, goals, milestones and approved reports, counted from the records, by day, week, month, quarter or year, with charts and a table of the numbers | |
| 2. Organization | The nine positions and more, several per person, rights per area, departments, who answers for what, an activity log | |
| 3. Marketing | Work plans, campaigns, a content calendar with approval, reuse for other channels, teasers and launches, reports by day or week, results counted as inquiries, leads, meetings and deals | Posting to Facebook, LinkedIn or Instagram: a person posts, marks it, and enters the numbers |
| 4. Sales | Businesses, contacts, a pipeline with every stage asked for, history, follow-ups, referrals, markets in order of priority, prospects from a spreadsheet, results | |
| 5. Cold email | Mailboxes, templates, signatures, attachments, scheduled campaigns that another person approves, follow-ups (seven days, changeable), replies noted, a list nobody can write to | Reading the inbox by itself; counting opens |
| 6. Products | Portfolio and roadmap, research, customer validation, requirements, backlog, milestones, pricing, launch readiness, subscriptions. Every product starts as proposed | |
| 7. Projects | Manager, primary and backup developer, contingency plan (needed before a project is active), milestones, deliverables, risks, task dependencies, documents, upkeep, delay alerts, client report | |
| 8. Quality | Test cases, runs, bugs with severity, releases that need tests, a QA sign-off and someone else's approval, release history, results from a build machine | AI-written tests |
| 9. Support | Tickets through every step asked for, priorities, response and solve times, pictures, a private page per client, agreements and renewals, ratings, who may reach production and until when | |
| 10. Finance | Invoices, payments, receivables, expenses with approval, AI tools and other regular costs, accounts and reserves, profit and loss, cash flow, forecast; expected money kept apart from collected | Official BIR invoices or receipts |
| 11. Profit sharing | Plans that set each pool's share and the commission, from gross or net, approved by two executives; share-outs per person; payouts only against a signed agreement; history | |
| 12. Communication | Announcements, memos, meetings with minutes, attendance and action items, reminders, one company calendar | |
| 13. Reports | Daily and weekly reports that start with what the tracker knows, approved by the head, added up per department | |
| 14. Goals | Yearly and quarterly goals with owners, deadlines and progress counted from records | |
| 15. Readiness | The sixteen items for January, with owners, dates, states and files | |
| 16. Assistant | Summaries, bottlenecks, risks, follow-ups, marketing ideas, email drafts and minutes, from only what the person may see. Works without AI; with a key, Claude writes it | Sending anything by itself |
| Privacy (added after) | Erasing a person's data when they ask, under the Data Privacy Act: found by email or name, shown first, then taken out of every record and the activity log. Money records stay. A restored backup is erased again | The mail server, downloaded backups and the AI service |

Across all of them: search, filters, sorting, pages, spreadsheet export, notifications, comments and files on records, empty
states, errors in plain words, light and dark, phones, and compact forms.

## 3. Database changes

Migrations are numbered files in `migrations/`, each run once, in order, when the tracker starts. A migration that has run is
never edited.

| File | Adds |
| --- | --- |
| 001 | The tracker as it was |
| 002 | Positions, rights, departments, settings, the activity log, approvals, comments, row-level security |
| 003 | Reminders sent once |
| 004 | Readiness checklist |
| 005 | Products, research, milestones, features, prices, launches |
| 006 | Markets, businesses, contacts, deals, history |
| 007 | Work plans, campaigns, content |
| 008 | Mailboxes, templates, attachments, campaigns, messages, the no-write list |
| 009 | Announcements, meetings, attendance, calendar |
| 010 | Daily and weekly reports |
| 011 | Goals and check-ins |
| 012 | Project plans, deliverables, risks, documents, upkeep, task dependencies |
| 013 | Test cases, runs, bugs, releases, build keys |
| 014 | Tickets, agreements, production access, client links |
| 015 | Accounts, ledger, invoices, payments, expenses, tools, transfers, subscriptions |
| 016 | Profit sharing: plans, share-outs, payouts, agreements |
| 017 | The dashboard's own right |
| 018 | The assistant's answers |
| 019 | What was erased on request, without names or addresses |

Now 90 tables, all with row-level security, 226 policies and 147 triggers. Old data from `data/tracker.db` comes over with
`npm run restore`.

## 4. Security

- **Rights twice.** The server checks each request, and the database checks it again with row-level security, as a role that
  cannot do anything by itself. Tests try every kind of record as every position, straight against the database.
- **Log.** The database writes it. Nobody, admins included, can change or remove a line.
- **A second person** approves email campaigns, content, products, releases, agreements, expenses, transfers, reports,
  share-outs and access to production, and pay plans take two executives. While one person holds all the positions that
  approve, an admin can turn the second-person rule off under Settings.
- **Money** moves through a ledger nobody can change. Issued invoices do not change, and payments are reversed, not edited.
- **Sign-in.** Passwords with scrypt; sessions as hashed tokens in an `HttpOnly`, `SameSite=Strict`, `Secure` cookie; ten wrong
  tries, then 15 minutes; temporary passwords must be changed. Requests from other sites are refused; pages may not be framed.
- **Secrets** stay on the server. Mailbox passwords are sealed with AES-256-GCM and are in no backup. There are no keys in
  the repository, and `.env` is ignored by git.
- **Erasure on request** is for admins: it shows what would go first, needs their address (or name) typed to confirm, and keeps
  only fingerprints of addresses, so that restoring a backup erases the same again. Staff accounts and money records stay.
- **Outsiders** get only what they need: a client's link opens only their own requests, can be revoked and is rate limited; a
  build machine's key can only add test results; a stop link only stops emails.
- **AI.** Only what the person asking may see is sent, answers are private to them, and nothing goes out without approval.
- **Packages.** `npm audit` found no known problems (31 December 2026). Running it needs `pg` and `nodemailer`, plus the
  official Anthropic SDK, which is used only when a key is set.

Found and fixed along the way: before the first admin existed, anyone could keep guessing the setup code; and in the new
assistant, before it was committed, a line in the log could show a client's name to people who may not see Sales.

## 5. Tests

On a clean copy of the last change to the code, 31 December 2026:

| What | Result |
| --- | --- |
| Unit, integration, permission and database tests, on an in-process Postgres | 171 passed |
| The same, on a real Postgres 16 | 174 passed |
| Browser tests (Chromium, desktop and phone widths, light and dark) | 39 passed |
| With a database user without superuser rights, as on Supabase | 174 passed |
| On GitHub: Node 22.16 and 24 on Linux, Windows and macOS, a real Postgres, a browser | All passed |

`tests/journey.test.js` is the end-to-end run: one client from a post to a signed deal, a project, a release, a ticket, the
money, its profit share and the reports, each step by the position that takes it. The tests of the old tracker still pass.

## 6. What is left, and known limits

- **Not deployed.** It has not yet run on Vercel with a real Supabase database.
- **AI not tried against the real service**: the build environment cannot reach it, so tests use a stand-in. Try it once after
  adding the key. It costs money per use.
- **Email not sent through a real mail server** yet. Send a test from your mailbox, and set up SPF, DKIM and DMARC for the
  domain.
- **Official invoices.** The invoices here are for billing and records. For BIR invoices and receipts, ask your accountant.
- **Data privacy.** Before real prospect and client data goes in, publish a privacy notice, and check with whoever advises the
  company what the Data Privacy Act asks of it. Erasing on request is built in, with limits: it does not reach your mail
  server's folders, downloaded backups or what was sent to an AI service; backups made before keep a copy until newer ones
  replace them (restoring one erases it again, except for someone who was only ever mentioned by name); and files that the
  team attached to their requests or deals are listed for you to check, not removed.
- **Plans.** Vercel's free plan is for non-commercial use; Supabase's free plan has 500 MB and pauses after a week unused.
  Daily backups are kept in the same database, so download one now and then.
- **Not tried**: Safari, Firefox, real phones, and heavy load.
- **The GitHub repository is public.** Company strategy was kept out of it. Consider making it private.

## 7. Deployment

The steps are in the [README](../README.md#put-it-online). In short:

1. Supabase project in Singapore; copy the transaction pooler address.
2. Vercel: import the repository; set `DATABASE_URL`, `SETUP_CODE` and `SECRET_KEY` for Production only; deploy.
3. Open it, make the first admin account, add a second admin, then everyone else with their positions.
4. `npm run restore` for old data; load the starter file under Settings; set the goals; download a backup.
5. Later: the mailbox under Email, and an `ANTHROPIC_API_KEY` if you want the assistant to write with AI.

Once Vercel is connected, every push to `main` deploys by itself. Keep `main` for what you have approved.

## 8. Documentation

[README](../README.md) (features, setup, who may do what, email, the assistant, the client's page, backups, the code),
[audit.md](audit.md), [roadmap.md](roadmap.md), and this report.

## 9. Ready for production?

**Ready for a first deployment and internal use**, once these are done on the real system: sign in and walk the readiness
checklist, send one test email, download a backup, and add a second admin. It is not proven in production until then. It is
**not** a replacement for BIR-registered invoicing, and it does not read email replies by itself.

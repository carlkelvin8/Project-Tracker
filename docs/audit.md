# Audit of the system before the upgrade

Made on 31 December 2026, at commit `a247689`, before any of the business modules were built. It says what was there, what
was missing, and what that means for the work. `roadmap.md` says in which order it is done.

## What it is

A project tracker for one company. The page is plain HTML, CSS and JavaScript in `public/`, without a build step. One Node
function answers everything under `/api/`. The data is in Postgres. It is made to run on Vercel, with the database on
Supabase, and `pg` is the only package it needs to run. At the time of the audit, nothing was deployed yet.

| Part | State | What it means for the upgrade |
| --- | --- | --- |
| Sign-in | Passwords with scrypt and a salt, sessions as hashed tokens in an `HttpOnly`, `SameSite=Strict` cookie, a wait after ten wrong tries, temporary passwords that must be changed | Kept as it is |
| Roles | Two: `admin` and `member` | Too coarse for nine positions. Extended, not replaced |
| Access to projects | For everyone, or for the people an admin picks. Checked on the server for every project, task and file | Kept. New records about a project follow it |
| Projects and tasks | Board, list, calendar, timeline, time tracking, comments, files, templates, client report, undo | Reused. Action items, marketing assignments and the like become tasks, so that there is one list of work |
| Two people at once | Changes to different things are merged; the same thing asks the second person | The same rule for the new records |
| Live updates | Open pages ask for a version number every few seconds | Extended with a second number, so that a sale does not make every page read all tasks again |
| Notifications | In the page and on the device, but only about tasks | Extended to every kind of record |
| History | Each task has its own. Nothing about people, projects or rights | A log of every change, which nobody can edit, is needed |
| Files | Up to 10 MB, in the database, only on tasks | Extended to every kind of record |
| Backups | Daily, in the same database, with downloads and restore | Has to cover every new table |
| Database | Tables in a schema that Supabase's public API does not offer, with row security on and no policies, so only the server gets in | Good start. Policies per person are added, so that the database itself refuses what someone may not do |
| Migrations | A list of SQL steps inside `db.js`, each run once | Moved to numbered files in `migrations/` |
| Tests | 71 without a browser, on an in-process and a real Postgres, and 17 in a browser; on Linux, Windows and macOS | Every module adds its own. All of the old ones have to keep passing |
| Look | Blueprint blue, Anton and Manrope, compact forms like a drawing's title block, light and dark | Reused for everything |

## What was missing

| Module | Was there | Missing |
| --- | --- | --- |
| 1. Executive dashboard | Counts of projects and tasks | Everything about sales, money, marketing, support and goals; charts; periods |
| 2. Organization | Two roles | Positions, several for one person, rights per area, departments, activity log, who answers for what |
| 3. Marketing | A campaign template for a project | Plans, campaigns, content with approval, engagement, results from leads |
| 4. Sales | A client's name on a project | Businesses, contacts, deals, history, follow-ups, referrals, analytics |
| 5. Cold email | Nothing | Mailboxes, templates, signatures, approval, sending, follow-ups, replies, unsubscribing |
| 6. Products | Nothing | Portfolio, everything from research to launch, pricing, subscriptions |
| 7. Projects | Boards, dates, reports | Manager and backup, contingency plans, milestones, dependencies, risks, deliverables, delay alerts, upkeep |
| 8. Quality | Nothing | Test cases, runs, bugs, releases that need verification and approval |
| 9. Support | Nothing | Tickets, a way in for clients, response times, agreements, a register of who can reach production |
| 10. Finance | Nothing | Invoices, payments, expenses, tools, reserves, reports, forecast |
| 11. Profit sharing | Nothing | Everything |
| 12. Communication | Comments on tasks | Announcements, meetings, minutes, attendance, reminders, one calendar |
| 13. Reports | Time sheets | Daily and weekly reports with approval |
| 14. Goals | Nothing | Everything |
| 15. Readiness | Nothing | Everything |
| 16. Assistant | Nothing | Everything |

## Risks, and what is done about them

| Risk | What is done |
| --- | --- |
| Money and pay next to project data, in one system | Rights per area; the same rules a second time as row-level security in the database; a log of every change that cannot be edited |
| A mistake in one of many new screens lets someone see too much | All records go through one engine that checks rights, instead of each screen doing its own; tests try every kind of record as every position |
| Email is sent to people outside the company | Nothing goes out without approval by a second person; everyone who unsubscribes is never written to again; a daily limit |
| Restoring an old backup could send old emails again, or give back removed rights | Restoring pauses campaigns, keeps the list of people not to write to, and leaves accounts and rights as they are now |
| Vercel has no process that keeps running, and its free plan starts a job only once a day | What is due is done by the daily job and, during the day, while anyone has the system open |
| Supabase's free plan has 500 MB and 5 GB of traffic a month | Lists come in pages; the version number is split in two; files count toward the 500 MB, and the backups page shows the size |
| More code in one page | New parts are in files of their own; the old ones change only where the new have to connect |
| Services that cost money | None is needed. The AI assistant works only once someone sets a key for it, and everything else works without it |

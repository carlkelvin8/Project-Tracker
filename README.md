# Project Tracker

Track projects, tasks and due dates, in the look of the IzipCore website.

- **Overview**: what is overdue, what is due in 7 days, and how far along each project is
- **Board** for each project: To do, In progress, Review, Done. Drag cards, or use the status menu on each one
- **My tasks**: what is yours and not done, by when it is due
- **Notifications**, live, when someone gives you a task, writes `@` and your name in a comment, or comments on a task
  that is yours or that you commented on, and a reminder on the day that something of yours is due
- **All tasks**: search, and filter by status, owner and priority
- **Calendar**: due dates by month; choose a day to add a task on it
- **Timeline** (Gantt): when each task starts and is due, by project. Drag a bar to move it, or its ends to change one date
- **Time**: start a timer on a task or type in what it took, next to an estimate. See it by week or month and download it
  for a spreadsheet. Everyone sees the total for a task; who worked when is for admins, and for the person
- **Who has what**: open and overdue tasks for each owner
- **Tasks** can have a checklist, web links, and a daily, weekly or monthly repeat. Finishing a repeating task adds the next one
- **Comments and history** on each task: who said what and when, and who changed its status, owner, dates and more. People can remove their own comments; admins can remove any
- **Files** on each task, up to 10 MB each. People can remove the files they added; admins can remove any
- **Templates**: start a project from a built-in one, or copy the tasks of any project
- **Client report** for each project, to print or save as PDF. It leaves out owners, notes, comments, files, links, priorities and time
- **Shared**: everyone signs in to the same projects, and sees changes within seconds. If two people edit the same task, both changes are kept; if they changed the same thing, the second is asked first
- **Access**: a project is for everyone, or only for the people an admin picks. Admins see all of them
- **Roles**: members can add and change projects and tasks. Admins can also delete projects, import backups and manage people
- **Team**: departments, who holds which positions, and who answers for what, with someone who steps in for them. Each
  person's page shows everything with their name on it
- **Rights** by position: nothing, see, change or approve, for each area of the company. Someone with several positions can
  do what any of them can
- **Readiness**: the checklist for the first day of operations, with who sees to each item, by when, its documents, and what
  is in the way. It can start with the usual ones
- **Products**: the portfolio by priority, each from an idea through market research, customer validation and an approval to
  development and launch. With its research, backlog, first version, milestones, prices and launch list, and a roadmap by
  quarter. It says what is missing before a product can be approved or launched
- **Sales**: businesses and contacts by market, a pipeline from the first prospect to onboarding, who has to be followed up
  with on which day, and everything that was said. A won deal starts its project with the onboarding tasks. Prospects can
  come from a spreadsheet, and results are shown by day, week, month, quarter or year
- **Marketing**: work plans, campaigns, and a content calendar in which each post is made, approved by someone else, posted
  and counted. What worked can be used again for other channels. The report, by day or by week, counts the inquiries,
  leads, meetings and deals it brought in before the posts
- **One clock**: times of the company's records are in Manila time for everyone
- **Settings** for the whole company, on one page. Whoever can approve in an area can change what is about it
- **Activity log**: every change to the company's records, sign-ins and rights: by whom, when, from what, to what
- **Search** in everything you may see, with Ctrl K, or Command K on a Mac
- **Light and dark**: follows the device, or pick one at the bottom of the menu. Printing is always light
- **Installable** on phones and computers, with its own icon. Notifications can also show outside the page while the
  tracker is open
- Undo after deleting, plus backup export and import

## Put it online

It runs on [Vercel](https://vercel.com), and keeps its data in [Supabase](https://supabase.com). Nothing else is needed.

1. **Supabase.** Make a project in the region **Southeast Asia (Singapore)**, and save the database password it gives you.
   Then choose **Connect**, **Transaction pooler**, and copy the address. Put your password in it where it says so.
2. **Vercel.** Import this repository as a new project. Before you deploy, add two environment variables, for
   **Production** only:
   - `DATABASE_URL`: the address from step 1
   - `SETUP_CODE`: a long random code that you make up
3. **Deploy**, then open the address Vercel gives you. Enter the setup code, and you have the first admin account. Add
   everyone else under **People**. Each person gets a temporary password and chooses their own when they sign in.

After this, every push to `main` deploys by itself. The tables are made, and later brought up to date, by the tracker.

- **Another region?** Set the same one for both: `regions` in `vercel.json` has Vercel's name for it. Far apart, every click is slow.
- **Previews** of other branches say that `DATABASE_URL` is not set. That is on purpose: they should not work on the real data.
  To use them, give them the address of a second Supabase project.
- **Plans.** Vercel's free Hobby plan is for personal, non-commercial use; a business needs Pro. Supabase's free plan has
  500 MB for the database and 5 GB of traffic a month, and pauses a project after a week without use. The daily backup counts
  as use.

## Run it on a computer

For trying things out, or for the commands below. You need [Node](https://nodejs.org) 22.16 or later. In this folder, make a
file named `.env` with one line, the address from step 1:

```
DATABASE_URL=postgresql://postgres.abc:PASSWORD@aws-0-ap-southeast-1.pooler.supabase.com:6543/postgres
```

Then:

```
npm install
npm start
```

It is at http://localhost:3000. With the address of the hosted tracker, this shows the same projects.

These can be set in the terminal, or in `.env`, one `NAME=value` on each line.

| Setting | Default | What it does |
| --- | --- | --- |
| `DATABASE_URL` | | The address of the database, with its password. Keep it secret: it opens everything |
| `SETUP_CODE` | a new one, shown when it starts | The code for creating the first admin account |
| `PORT` | `3000` | The port |
| `HOST` | `127.0.0.1` | Only this computer can connect. Use `0.0.0.0` to let others on your network in |

**Coming from the version that kept its data in `data/tracker.db`?** This brings everything over to the database in `.env`,
accounts and files too:

```
npm run restore -- data/tracker.db
```

It only reads that file. Everyone signs in again with the password they had.

**On a phone or as an app.** Open the tracker and choose **Install the app**, or on an iPhone, Share and then Add to Home
Screen. Browsers offer this, and notifications outside the page, only over `https` or on the computer the server
runs on. It needs the server to be reachable: only the empty page is kept on the device, never the projects.

## Where the data lives

Everything, attached files included, is in the database, in a schema named `tracker`. Supabase's public API does not offer
that schema, and its tables let nobody in but their owner. Deleted projects and tasks leave it for good after 30 days.
**Export a backup** saves only the projects and tasks as JSON, without the accounts, attached files or tracked time;
importing one adds what is missing and replaces nothing. A project that was limited to some people comes in for admins only,
until one of them picks the people again.

## Who may do what

Being an admin is about the tracker: people, rights, backups. **Positions** are about the company, such as CEO, CFO or
developer. Admins give them under **People**, as many as someone needs. What each position can do in each area is a table
under **Team**, **Rights**, which admins can change, and where they can add positions.

- **See**, **Change** and **Approve** each include the one before. Admins see and change everything, but approving always takes
  a position, for them too. Where something needs a second person, nobody can approve their own.
- **The database checks it as well.** Every request runs as a role that cannot do anything by itself, with row-level
  security that looks up the rights of the person who asks. A mistake in the code of the page or the API does not open what
  someone may not see.
- **The activity log is written by the database**, not by the code that makes the change, and nobody can change or remove a
  line, admins included.

## Backups

The tracker makes a backup every day and keeps the newest of each of the last 7 days, 4 weeks and 6 months. Admins see them
under **Backups**, where they can also make one, download one, or restore one. If one fails, or none is made for three days,
admins see it on the overview. A removed file stays in the database until no backup has it any more.

**Keep some elsewhere.** They are in the same database, so they undo mistakes, but do not help when the database itself is
lost. Download one now and then. Downloads hold everything, accounts included, so keep them where only you can open them.

**Restoring in the app** brings back projects, tasks, comments, files, time and the company's records. Accounts, positions,
rights and the activity log stay as they are now. The current state is backed up first.

**If the database is gone**, make a new one, put its address in `.env` and run:

```
npm run restore -- path/to/tracker-2026-01-31T03-00.backup
```

This brings back everything, accounts included. If the database is in use, what is there now becomes a backup first.

**Moving from the very first version**, which kept projects in the browser: open `public/index.html` in that browser, export
the projects it offers, then sign in to the new one and import that file.

**Forgotten passwords.** An admin can reset anyone else's under **People**. If no admin can sign in, run this in this folder,
with `DATABASE_URL` in `.env`, and add an email if there is more than one admin:

```
npm run recover -- name@example.com
```

It makes that account an admin with a temporary password. The tracker can stay running. Anyone who has `DATABASE_URL` can
do this, so keep it safe.

## Code

| File | What it holds |
| --- | --- |
| `server.js` | The API, and the page when it runs on a computer |
| `db.js` | Accounts, projects and tasks: everything that reads or changes them |
| `desk/` | The company's records. `records.js` lists, checks, saves and logs any kind of them; each other file is one area |
| `refused.js` | How the server says no, in words for people |
| `migrations/` | The tables. Each file runs once on a database, in order. To change the tables, add a file |
| `api/index.js`, `vercel.json` | What Vercel runs, and how |
| `postgres.js`, `supabase-ca.js` | The connection to the database |
| `backups.js` | What a backup looks like, and which ones to keep |
| `start.js`, `commands.js` | Checks the Node version, reads `.env`, runs the command |
| `public/` | The page. Only this folder is ever sent to a browser |
| `public/store.js` | Rules about projects and tasks, used by the page and the server |
| `public/kinds.js`, `public/kinds/` | What each kind of record holds, who may see it, and the steps it goes through; a file for each area. Used by the page and the server |
| `public/app.js` | Projects and tasks: views, forms, drag and drop |
| `public/ui.js` | Small things that every part of the page uses |
| `public/desk.js`, `public/sheet.js` | Lists, boards, pages and forms for any kind of record |
| `public/areas/` | What is special about an area: its pages, and what is not a plain list |
| `public/period.js`, `public/chart.js` | Days, weeks, months, quarters and years, and the charts over them |
| `public/theme.js` | Light or dark, set before the page is drawn |
| `public/sw.js`, `public/manifest.webmanifest` | Installing, and notifications outside the page |
| `public/styles.css`, `public/desk.css` | The theme; its colors are at the top of the first |

To add a kind of record, describe it in `public/kinds/`, add its table in a new file in `migrations/` (one `create table` and
one `select protect(…)`, which sets up its rights, log and history), and name it in a file in `desk/`. Its list, page, form,
search, backup and rights then work, and the tests that go over all kinds cover it.

Run the tests with `npm test`. They bring their own Postgres; to use a real one, set `TEST_DATABASE_URL`. The browser tests, which click through the real page, need a browser once:

```
npm install
npx playwright install chromium
npm run test:browser
```

The theme, logo mark and Izi pictures come from the `izip-marketing-agent` repository.
The Anton and Manrope fonts are under the SIL Open Font License; see `public/assets/fonts`.

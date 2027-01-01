# Project Tracker

Track projects, tasks and due dates, in the look of the IzipCore website, and run the company around them: sales,
marketing, email, products, delivery, quality, support, money and an assistant. What was built, how it was tested and what
is still missing is in [the implementation report](docs/report.md).

- **Overview**: what is overdue, what is due in 7 days, and how far along each project is
- **Board** for each project: To do, In progress, Review, Done. Drag cards, or use the status menu on each one
- **My tasks**: what is yours and not done, by when it is due
- **Notifications**, live, when someone gives you a task, writes `@` and your name in a comment, or comments on a task
  that is yours or that you commented on, and a reminder on the day that something of yours is due
- **All tasks**: search, and filter by status, owner and priority
- **Calendar**: due dates by month; choose a day to add a task on it
- **Timeline** (Gantt): when each task starts and is due, by project, with each project's milestones and what a task still
  waits for. Drag a bar to move it, or its ends to change one date
- **Time**: start a timer on a task or type in what it took, next to an estimate. See it by week or month and download it
  for a spreadsheet. Everyone sees the total for a task; who worked when is for admins, and for the person
- **Who has what**: open and overdue tasks for each owner
- **Tasks** can have a checklist, web links, and a daily, weekly or monthly repeat. Finishing a repeating task adds the next one.
  A task can wait for others of its project: it is not done before they are, and they never wait for each other in a circle
- **Comments and history** on each task: who said what and when, and who changed its status, owner, dates and more. People can remove their own comments; admins can remove any
- **Files** on each task, up to 10 MB each. People can remove the files they added; admins can remove any
- **Templates**: start a project from a built-in one, or copy the tasks of any project
- **Client report** for each project, to print or save as PDF, with its deliverables and milestones. It leaves out owners,
  notes, comments, files, links, priorities and time
- **Shared**: everyone signs in to the same projects, and sees changes within seconds. If two people edit the same task, both changes are kept; if they changed the same thing, the second is asked first
- **Access**: a project is for everyone, or only for the people an admin picks. Admins see all of them
- **Roles**: members can add and change projects and tasks. Admins can also delete projects, import backups and manage people
- **News**: announcements and numbered memorandums, for everyone or for one department, with who has read them. A
  memorandum goes out once someone who can approve says so. What was published does not change; it is withdrawn
- **Meetings**: weekly, monthly and quarterly ones are planned once and put themselves on the calendar, where each can be
  moved or cancelled. People say whether they come, and hear of it the day before and, while anyone has the tracker open, a
  few minutes before. Then: who came, the minutes, the decisions, and what someone has to do, as ordinary tasks. What is
  still open shows up at the next one. A meeting can also be only for those in it
- **Company calendar**: meetings, holidays, who is away, milestones and launches, and if you like the checklist, campaigns
  and posts
- **Reports**: a daily and a weekly one from everyone with a position. It starts with what the tracker knows (tasks,
  hours, talks with clients, deals, posts), is written on one page in six boxes, and goes to the head of the department,
  who approves it or sends it back. Heads can report for the whole department. Approved ones are added up by department,
  day, week, month, quarter or year, without counting anything twice, with what is in the way first. Whoever has not sent
  theirs is told, and nobody is expected to on weekends, holidays or while away
- **Dashboard**, at the top of the menu for the CEO and the other chiefs (an admin can change who): prospects and
  leads, clients and conversion, money collected and spent, what recurs every month, projects, tickets, marketing results,
  products, goals and milestones, and what the approved reports say, with what is late or behind listed first. Charts by
  day, week, month, quarter or year, each also as a table. Every number is counted from the records, and each part shows
  only to those who may see its area
- **Assistant**: ask how the company or the week is going, what the reports say, what is slowing things down, which
  projects are at risk, whom to follow up, what to try in marketing, for an email draft or the summary of a meeting. It
  reads only what you may see, and sends and approves nothing. More under [Assistant](#assistant)
- **Goals** for a year or a quarter, each with a target, a deadline and someone who answers for it. The tracker counts what
  it can (deals, clients, posts, emails, tasks finished on time, milestones), and the rest is noted along the way. Each is
  shown against how much of its time is gone. Goals in pesos are seen by those who set goals, finance, and whoever answers
- **Team**: departments, who holds which positions, and who answers for what, with someone who steps in for them. Each
  person's page shows everything with their name on it
- **Rights** by position: nothing, see, change or approve, for each area of the company. Someone with several positions can
  do what any of them can
- **Readiness**: the checklist for the first day of operations, with who sees to each item, by when, its documents, and what
  is in the way. It can start with the usual ones
- **Products**: the portfolio by priority, each from an idea through market research, customer validation and an approval to
  development and launch. With its research, backlog, first version, milestones, prices and launch list, and a roadmap by
  quarter. It says what is missing before a product can be approved or launched
- **Projects**: a new one is in planning until its plan names a project manager, a primary developer and a backup, and
  says what happens when something goes wrong. An active one keeps those. Each plan has its deliverables (accepted by
  name), risks, documents, contract, maintenance and what to check before going live. Health shows which projects are late
  or at risk, and why, and whoever manages one is told weekly
- **Quality**: a release goes to production one step at a time: tested, signed off by QA, approved by someone else (the CEO
  or the CTO for a critical one), then deployed, with its way back written down. Test cases, test runs marked case by case
  or imported from a JUnit report, bugs by severity that anyone can report, and the history of what went out. A build can
  send its own results, see [Test results from a build](#test-results-from-a-build)
- **Support**: tickets from acknowledged to closed, each due by the response times of the business's agreement, with a
  developer's fix checked by QA and the client told before it closes. Maintenance agreements with what they pay, when they
  renew and what is included. Who may reach production systems, what for and until when, approved by someone else. Each
  client can have [their own page](#the-clients-page), without an account
- **Finance**, for the CFO and those allowed: invoices that get their number when issued and no longer change after,
  payments (never more than is owed, and reversed rather than edited), expenses approved by someone else before they are
  paid, AI tools and other regular costs with reminders, accounts and reserves with a ledger nobody can change, transfers
  that need a second person, and clients' subscriptions. Monthly invoices for agreements and subscriptions are drafted by
  themselves. Profit and loss on money that moved, cash by month, and a six-month forecast that keeps what is expected
  apart from what came in. Invoices print or save as PDF; they are not official BIR receipts
- **Profit sharing**: plans that set the percent of each pool (developers, project management, QA, support, marketing and
  what the company keeps) and the commission, cut from net profit or gross revenue, and approved by two executives before
  they count. A share-out takes what a project collected less what it cost, each payment and cost counted once, suggests
  who worked on it, and splits each pool by weight. Once another executive approves it, everyone in it sees how it came
  about and their own part. A payout is paid only with a signed agreement on file, is recorded as an expense, and is owed
  again if that expense is reversed
- **Sales**: businesses and contacts by market, a pipeline from the first prospect to onboarding, who has to be followed up
  with on which day, and everything that was said. A won deal starts its project with the onboarding tasks. Prospects can
  come from a spreadsheet, and results are shown by day, week, month, quarter or year
- **Marketing**: work plans, campaigns, and a content calendar in which each post is made, approved by someone else, posted
  and counted. What worked can be used again for other channels. The report, by day or by week, counts the inquiries,
  leads, meetings and deals it brought in before the posts
- **Email**: campaigns to businesses that do not know the company yet, from the company's own mailboxes. Each person is
  written to by name, with words only for them if you like, and sees the same signature under every email. Someone else
  approves a campaign before it goes out, follow-ups come after seven days, and whoever answered or asked for no more gets
  none. Also templates, proposals, and the approved files that go along. More under [Email](#email)
- **One clock**: times of the company's records are in Manila time for everyone
- **Settings** for the whole company, on one page. Whoever can approve in an area can change what is about it
- **Activity log**: every change to the company's records, sign-ins and rights: by whom, when, from what, to what
- **Search** in everything you may see, with Ctrl K, or Command K on a Mac
- **Light and dark**: follows the device, or pick one at the bottom of the menu. Printing is always light
- **Installable** on phones and computers, with its own icon. Notifications can also show outside the page while the
  tracker is open
- Undo after deleting, plus backup export and import
- **Guide** on the first visit, with an arrow to each part of the page; **Show the guide** in the menu opens it again

## Put it online

It runs on [Vercel](https://vercel.com), and keeps its data in [Supabase](https://supabase.com). Nothing else is needed.

1. **Supabase.** Make a project in the region **Southeast Asia (Singapore)**, and save the database password it gives you.
   Then choose **Connect**, **Transaction pooler**, and copy the address. Put your password in it where it says so.
2. **Vercel.** Import this repository as a new project. Before you deploy, add two environment variables, for
   **Production** only:
   - `DATABASE_URL`: the address from step 1
   - `SETUP_CODE`: a long random code that you make up
   - `SECRET_KEY`: another one, of at least 32 characters. It seals the passwords of the company's mailboxes. Only needed
     for sending email, and it can be added later
   - `ANTHROPIC_API_KEY`: optional, for the [assistant](#assistant) to write with AI. It can be added later
3. **Deploy**, then open the address Vercel gives you. Enter the setup code, and you have the first admin account (ten
   wrong codes, or passwords, from one place mean a 15 minute wait). Add everyone else under **People**. Each person gets a
   temporary password and chooses their own when they sign in. If you have a [starter file](#a-starter-file), load it under
   **Settings**.

After this, every push to `main` deploys by itself. The tables are made, and later brought up to date, by the tracker.

- **Another region?** Set the same one for both: `regions` in `vercel.json` has Vercel's name for it. Far apart, every click is slow.
- **Previews** of other branches say that `DATABASE_URL` is not set. That is on purpose: they should not work on the real data.
  To use them, give them the address of a second Supabase project.
- **Plans.** Vercel's free Hobby plan is for personal, non-commercial use; a business needs Pro. Supabase's free plan has
  500 MB for the database and 5 GB of traffic a month, and pauses a project after a week without use. The daily backup counts
  as use.

## A starter file

What is private to the company, like its markets, products and first pay plan, can be kept out of the code in a JSON file
that an admin loads under **Settings**, **Load a starter file**. Each record goes through the same checks as one typed in, so
a file approves nothing: products come in as proposed and pay plans as drafts. What is there already, by name, is skipped,
so loading it twice is harmless.

```json
{
  "settings": { "firstDay": "2027-01-04" },
  "markets": [{ "name": "Bakeries", "rank": 1, "about": "What they need from us" }],
  "products": [{ "name": "Order book", "rank": 1, "horizon": "now", "market": "Small bakeries", "problem": "…", "offer": "…" }],
  "pay_plans": [{ "title": "Project sharing", "basis": "net", "commission": 5, "commissionOn": "gross", "shares": { "company": 100 } }],
  "goals": [{ "title": "Ten clients", "year": 2027, "category": "clients", "measure": "won", "target": { "n": 10, "unit": "number" } }]
}
```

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

It is at http://localhost:3000. If there is no account yet, starting it makes the admin account `test@gmail.com` and shows
its password once. With the address of the hosted tracker, this shows the same projects.

These can be set in the terminal, or in `.env`, one `NAME=value` on each line.

| Setting | Default | What it does |
| --- | --- | --- |
| `DATABASE_URL` | | The address of the database, with its password. Keep it secret: it opens everything |
| `SETUP_CODE` | a new one each start | The code for creating the first admin account online |
| `SECRET_KEY` | | At least 32 random characters. Seals the passwords of mailboxes. With another key, they have to be entered again |
| `SITE_URL` | what Vercel says | Where people open the tracker, like `https://tracker.example.com`. Emails link to it. Set it when you use your own domain |
| `ANTHROPIC_API_KEY` | | Optional. A key of the Claude API, so the assistant can write with AI. Keep it secret |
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

## When someone asks to be erased

Under the Data Privacy Act, a person can ask for their data to be erased. First make sure that it really is them who asks.
Then an admin opens their contact and chooses **Erase their data**, or finds them under **Settings**, **Privacy**, by their
email address or first and last name. The page shows what would go and what stays; typing their address confirms it.

- **What goes:** their contact record, the emails to them and their entries in campaigns, the notes of talks with them,
  their support requests and the pictures they sent, and links to the client's page that carry their name or address. Their
  name, address and number are taken out of everything else, comments and the activity log too. Emails still waiting to go
  out are cancelled.
- **What stays:** money records and signed agreements, as the law has them kept, and the business they are at. Their address
  goes on the do-not-email list, and a list of prospects does not add it back.
- **What is left to you:** files that someone on the team attached to their requests or deals are listed, to open and check.
  A name or number that another person here also has is left where it is not surely theirs; the page says so.
- **Not reached:** the Sent folder and inbox of your mail server, backups that were downloaded, and what was already sent to
  an AI service. Delete those by hand where it can be done.

Staff accounts are not erased this way; an admin removes their access under **People**. The page keeps a list of erasures without
names or addresses, only fingerprints of addresses, so that restoring a backup erases the same again. The one thing it cannot
find again is someone only mentioned by name, with no contact record or address; the page says so when that is the case.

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

## Email

Someone who can approve in the area Email sets it up once:

1. Set `SECRET_KEY`, see above. Then add the company's name and postal address under **Settings**; they are in every cold email.
2. Under **Email**, **Mailboxes**, add a mailbox: its server, port and address are in the help of your mail provider. Enter its
   password there, never anywhere else. Google and Microsoft want an app password, made in the account, instead of the usual one.
   The database keeps it sealed, and it is in no backup.
3. Choose **Send a test**. It also says what your domain is missing (SPF, DMARC, DKIM). Without those, emails land in spam.
4. Add the company profile and the overviews of products under **Attachments**.

**What goes out, and when.** Only what someone approved, and in a campaign never the one who made it. Campaigns go out Monday to
Friday from 8:00 to 17:00 Manila time, at most 5 emails every 4 minutes from one mailbox, and never more than its limit for the day,
so that mail servers do not take them for spam. The tracker sends while someone has it open, and once every working morning. On
Vercel's Pro plan it can also send all day by itself: change the schedule of `/api/send` in `vercel.json` to `*/5 0-8 * * 1-5`. The
free plan refuses that.

**Follow-ups** come after seven days, which can be changed for one campaign or, under Settings, for all. On the day that some are due,
whoever looks after the campaign first reads the mailbox, notes who answered, and presses **I looked for answers**. The tracker
does not read the mailbox itself. An answer goes into the history of the contact, and someone who is interested becomes a deal.

**No more emails.** Every cold email has a link to stop, which works at once, without signing in. These addresses, those that asked in
an answer, and those that do not exist are on a list that nobody can write to, not with an approval either. They stay on it when
a contact is deleted or a backup restored.

**What it does not do.** It does not count who opened an email: that takes hidden pictures which tell on people, and the numbers are wrong
anyway. It does not send to anyone when it is not known where their details come from. Whether you may write to someone who did not
ask for it differs by country; the page warns about some that only allow it with consent, but looking up the rules is up to you.

## Assistant

It is near the top of the menu. What each person can ask depends on what they may see: how the company is doing needs the
dashboard, whom to follow up needs sales, and so on.

**Without a key**, it words the answers itself from the records: what to do next, what is late or stuck, whom to follow up,
and email drafts from your templates. This costs nothing, and nothing leaves the tracker.

**With AI.** Set `ANTHROPIC_API_KEY` on the server. The key is made in the [Claude Console](https://platform.claude.com/) and
is paid by use; it stays on the server, never in the browser, the database or a backup. Then an admin, or the CEO, chooses
the model on the Assistant page. Until then nothing is sent.

- **What goes to the AI service** (Anthropic): for one question, the records that the person asking may see and that the
  answer needs, such as names, amounts, dates and, for a meeting, its minutes. Contacts' email addresses and phone numbers
  are left out, as are passwords and files. Words that people typed into notes and minutes go as they are. Weigh that against
  what you promised your clients before you turn it on.
- **What it can do**: write text, nothing else. It has no way to send, approve or change anything. A draft email is saved
  as a draft, and goes out only when a person sends it, with the same checks and approvals as any other.
- **Privacy**: answers are private to the person who asked, and hidden once they may no longer see what they were made
  from. They are kept for 90 days, or 30 after their owner removes them.
- **Limit**: 40 AI answers a day for everyone together, which can be changed under **Settings** (0 turns AI writing off).
  When they are used up, or the service cannot be reached, the answer is worded from the records instead.

## Test results from a build

A build can send the results of its tests by itself, so QA sees them with the release.

1. Under **Quality**, **CI keys**, someone who can approve in Quality, or an admin, makes a key for one project or product.
   It is shown once. Keep it as a secret of the build, never in the code. It can only add test runs, and can be revoked.
2. After the tests, send a JUnit XML report, or just the numbers:

```
curl -sS -X POST https://your-tracker.example.com/api/ci/results \
  -H "Authorization: Bearer $TRACKER_KEY" -H "Content-Type: application/json" \
  --data "$(jq -n --rawfile junit report.xml --arg version "1.2.0" '{junit: $junit, version: $version, type: "regression"}')"
```

or `{"version": "1.2.0", "type": "e2e", "passed": 120, "failed": 0, "skipped": 2}`. `type` is `function`, `regression`,
`e2e`, `acceptance`, `security` or `speed`; `title`, `environment` and `link` (to the build) can be added. A report can be up
to 4 MB. The run goes with the release of the same version, unless that one was signed off already. Keys are not in backups:
after restoring one, make them again.

## The client's page

Under **Support**, **Client links**, or on one of their tickets, make a link for a business and send it to them. It opens
`/help.html`, where they report problems with pictures, follow them, write back and rate the answer. No account or password.

- The link is the key: whoever has it sees that business's requests. It is shown once, only its hash is kept, and it can be
  revoked. Make a new one if it went to the wrong person.
- They see only their own business's requests: what they sent, the comments and files marked for them, and how far it is.
  Never internal comments, other clients, or a ticket marked "Only for us".
- A link can send at most 20 new requests and 100 messages a day, and 5 pictures (PNG, JPG, GIF or WebP, up to 3 MB) on a
  request. Links are not in backups: after restoring one, make new ones.

## Backups

The tracker makes a backup every day and keeps the newest of each of the last 7 days, 4 weeks and 6 months. Admins see them
under **Backups**, where they can also make one, download one, or restore one. If one fails, or none is made for three days,
admins see it on the overview. A removed file stays in the database until no backup has it any more. The same goes for data
erased on request: backups made before keep it until newer ones replace them (up to 6 months, longer for one made by hand),
and restoring one erases it again.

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
| `mail.js`, `desk/sending.js` | Talks to mail servers, and what goes to them when. What may go out is decided in `desk/email.js` |
| `settings.js` | The settings from outside that are not about the database |
| `ai.js`, `desk/asking.js` | The AI behind the assistant, when there is a key for it. What it may read is gathered in `desk/assistant.js` |
| `refused.js` | How the server says no, in words for people |
| `migrations/` | The tables. Each file runs once on a database, in order. To change the tables, add a file |
| `api/index.js`, `vercel.json` | What Vercel runs, and how |
| `postgres.js`, `supabase-ca.js` | The connection to the database |
| `backups.js` | What a backup looks like, and which ones to keep |
| `start.js`, `commands.js` | Checks the Node version, reads `.env`, runs the command |
| `public/` | The page. Only this folder is ever sent to a browser |
| `public/store.js` | Rules about projects and tasks, used by the page and the server |
| `public/kinds.js`, `public/kinds/` | What each kind of record holds, who may see it, and the steps it goes through; a file for each area. Used by the page and the server |
| `public/letters.js` | The words of an email: what differs from person to person, the signature, and the end. Used by the page and the server |
| `public/stop.html` | The page behind the link to get no more emails. It works without signing in |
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

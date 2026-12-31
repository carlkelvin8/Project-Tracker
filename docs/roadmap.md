# Roadmap

What is built, in this order, and why. Each step is a commit of its own, with its tests, and has to pass all the tests of the
steps before it. `audit.md` says what was there at the start.

The order follows two rules: what others build on comes first, and what the company needs from its first day, 4 January 2027,
comes before what it needs later.

| # | Step | Why here | State |
| --- | --- | --- | --- |
| 1 | Audit and roadmap | To know what to keep | Done |
| 2 | Foundation: migrations as files, rights in the database, a log of every change, one engine for all records | Everything else stands on it | Done |
| 3 | Organization: positions, rights, departments, activity log | Rights have to exist before there is anything to protect | Done |
| 4 | Readiness checklist | Needed before the first day | Done |
| 5 | Products | Sales, marketing, quality and finance refer to them | Done |
| 6 | Sales | The first prospects are written to in January | Done |
| 7 | Marketing | Its results are counted from sales | Done |
| 8 | Cold email | Needs contacts, templates and approval | Done |
| 9 | Announcements, meetings, calendar | Weekly meetings start on the first day | Done |
| 10 | Daily and weekly reports | From the first week | Done |
| 11 | Goals | Counted from the records of the steps above | Done |
| 12 | Projects: ownership, plans, risks, dependencies | Before new client work is taken on | Done |
| 13 | Quality and releases | Before anything goes to production | Done |
| 14 | Support, agreements, access to production | Once there are clients | Done |
| 15 | Finance | Collected and expected money, from invoices and agreements | Done |
| 16 | Profit sharing | Needs finance and projects | Done |
| 17 | Executive dashboard | Needs all of the above | Done |
| 18 | Assistant | Reads all of the above | Done |
| 19 | Full test run, security review, [report](report.md) | What is there before it goes live | Done. Deploying waits for approval |

## Decisions that hold for every step

- **One engine for records.** `public/kinds.js` says what each kind of record holds. The server checks what comes in against
  it, and the page draws lists, pages and forms from it. A new kind is mostly a description, not code.
- **Rights are checked twice**: by the server, which can say in words what is wrong, and by policies in the database.
- **Work is a task.** Action items from a meeting, or what has to be done for a campaign, are ordinary tasks with a link to
  where they came from. They show on the board, in My tasks and in the timeline.
- **Numbers come from records.** Nothing on a dashboard is typed in, except goals that someone chose to count by hand, and
  those say so.
- **Nothing is approved by itself.** Products start as proposed and pay plans as drafts. Email, expenses, pay and critical
  releases need a second person.
- **Forms stay short**: a title block with at most eight facts, and tabs for the rest.

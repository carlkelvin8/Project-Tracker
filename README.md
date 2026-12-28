# Project Tracker

Track projects, tasks and due dates, in the look of the IzipCore website.

- **Overview**: what is overdue, what is due in 7 days, and how far along each project is
- **Board** for each project: To do, In progress, Review, Done. Drag cards, or use the status menu on each one
- **My tasks**: what is yours and not done, by when it is due
- **Notifications**, live, when someone gives you a task, writes `@` and your name in a comment, or comments on a task
  that is yours or that you commented on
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
- **Shared**: everyone signs in to the same projects, and sees changes as they happen. If two people edit the same task, the second is told before anything is replaced
- **Access**: a project is for everyone, or only for the people an admin picks. Admins see all of them
- **Roles**: members can add and change projects and tasks. Admins can also delete projects, import backups and manage people
- **Installable** on phones and computers, with its own icon. Notifications can also show outside the page while the
  tracker is open
- Undo after deleting, plus backup export and import

## Run it

You need [Node](https://nodejs.org) 22.16 or later. There are no packages to install.

```
npm start
```

The first time, it prints a link for creating the admin account. After that, open http://localhost:3000 and add
everyone else under **People**. Each person gets a temporary password and chooses their own when they sign in.

These can be set in the terminal, or in a file named `.env` in this folder, one `NAME=value` on each line.

| Setting | Default | What it does |
| --- | --- | --- |
| `PORT` | `3000` | The port |
| `HOST` | `127.0.0.1` | Only this computer can connect. Use `0.0.0.0` to let others on your network in |
| `DB_FILE` | `data/tracker.db` | Where the data is kept |
| `BACKUP_DIR` | `backups`, next to the data | Where the daily backups go |

Passwords travel unencrypted over plain `http`. Before you put it on the internet, or on a network you do not trust,
put it behind a web server that adds `https` and sends `X-Forwarded-Proto: https`.

**On a phone or as an app.** Open the tracker and choose **Install the app**, or on an iPhone, Share and then Add to Home
Screen. Browsers offer this, and notifications outside the page, only over `https` or on the computer the server
runs on. It needs the server to be reachable: only the empty page is kept on the device, never the projects.

## Where the data lives

Everything is in one SQLite file, `data/tracker.db`, which git ignores. Deleted projects and tasks leave it for good
after 30 days. **Export a backup** saves only the projects and tasks as JSON, without the accounts, attached files
or tracked time; importing one adds what is missing and replaces nothing. A project that was limited to some people comes in for
admins only, until one of them picks the people again.

## Backups

The server makes a full backup every day, while people keep working, and opens it to check that it is whole. It keeps
the newest of each of the last 7 days, 4 weeks and 6 months. Admins see them under **Backups**, where they can also make
one, download one, or restore one. If a backup fails, admins see it on the overview.

**Put them on another disk.** By default they sit next to the data, so they help with mistakes but not with a dead disk.
This finds your other drives and synced folders, such as Google Drive or OneDrive, and lets you pick one:

```
npm run setup
```

It copies the backups made so far and saves the choice in `.env`. To name a folder yourself, use
`npm run setup -- "path/to/folder"`. Backups include the accounts, so choose a folder that only you can open.

**Restoring in the app** brings back projects, tasks, comments, files and time. Accounts stay as they are now. The current
state is backed up first.

**If the server or its disk is gone**, set it up again, and before starting it run:

```
npm run restore -- path/to/backup.db
```

This brings back everything, accounts included. A database that is already there is moved aside, not deleted.

**Moving from the earlier version**, which kept projects in the browser: open `public/index.html` in your browser,
export the projects it offers, then sign in to the new one and import that file.

**Forgotten passwords.** An admin can reset anyone else's under **People**. If no admin can sign in, run this on the
computer the tracker runs on, and add an email if there is more than one admin:

```
npm run recover -- name@example.com
```

It makes that account an admin with a temporary password. The tracker can stay running. Anyone who can run commands
in this folder can do this, so keep that computer's own login safe.

## Code

| File | What it holds |
| --- | --- |
| `server.js` | The web server and its API |
| `db.js` | Accounts and data in SQLite |
| `start.js` | Checks the Node version, reads `.env`, runs the command |
| `setup.js` | Choosing where backups go |
| `backups.js` | Making, checking and restoring backups |
| `public/` | The page. Only this folder is ever sent to a browser |
| `public/store.js` | Rules about projects and tasks, used by the page and the server |
| `public/app.js` | Views, forms, drag and drop |
| `public/sw.js`, `public/manifest.webmanifest` | Installing, and notifications outside the page |
| `public/styles.css` | The theme; its colors are at the top |

Run the tests with `npm test`. The browser tests, which click through the real page, need a browser once:

```
npm install
npx playwright install chromium
npm run test:browser
```

The theme, logo mark and Izi pictures come from the `izip-marketing-agent` repository.
The Anton and Manrope fonts are under the SIL Open Font License; see `public/assets/fonts`.

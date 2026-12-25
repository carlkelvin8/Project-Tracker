# Project Tracker

Track projects, tasks and due dates, in the look of the IzipCore website.

- **Overview**: what is overdue, what is due in 7 days, and how far along each project is
- **Board** for each project: To do, In progress, Review, Done. Drag cards, or use the status menu on each one
- **All tasks**: search, and filter by status and priority
- Undo after deleting, plus backup export and import

## Run it

Open `index.html` in a browser. There is nothing to install or build. Any static host, such as GitHub Pages, can serve it.

## Where the data lives

Projects are saved in the browser's local storage. They are not shared between people or devices.
Use **Export a backup** to move them or keep a copy. Importing a backup replaces what is there.

## Code

| File | What it holds |
| --- | --- |
| `store.js` | Data rules, with no page code |
| `app.js` | Views, forms, drag and drop |
| `styles.css` | The theme; its colors are at the top |

Run the tests with `node --test` (Node 22 or later).

The theme, logo mark and Izi pictures come from the `izip-marketing-agent` repository.
The Anton and Manrope fonts are under the SIL Open Font License; see `assets/fonts`.

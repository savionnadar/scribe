# Scribe

Scribe is a quiet, lightweight notes and to-do app built with plain HTML, CSS,
and JavaScript. It has no frontend framework, dependency install, or build
step. Use it in a browser, install it as a progressive web app, or host it
yourself.

## What Scribe can do

### Notes and writing

- Create notes and save changes as you type.
- Write in a rich Markdown-style editor or switch a note to plain text.
- Use the formatting toolbar or type Markdown shortcuts at the start of a
  line: `#`, `##`, or `###` for headings; `-` for a list; `1.` for a numbered
  list; `[]` for a checklist; and `>` for a quote.
- Open the `/` insert menu while writing for additional formatting options.
- Add tags, filter notes by tag, search note titles and contents, and pin
  important notes.
- Link tasks to notes, or turn a line in a note into a task.
- Download or copy a note as Markdown.

### To-do lists

- Create tasks with due dates, times, priorities, tags, and optional notes.
- Set tasks to repeat daily, weekly, or monthly. Completing a repeating task
  schedules its next occurrence.
- Break larger tasks into steps and track their completion.
- Filter tasks by all tasks, due today, upcoming, someday, high priority, or
  completed.
- Reorder tasks, select several at once, and apply bulk actions.
- Use the calendar view to see dated tasks and move tasks between days.
- Review daily progress, progress by tag, and a seven-day activity summary.
- Undo and redo task changes.

### Reminders and focus

- Set a reminder time and choose to be reminded on time, 10 minutes early, one
  hour early, or one day early.
- Enable browser notifications to receive reminders while Scribe is open.
- Export a task as a calendar reminder (`.ics`) to use with a calendar app.
- Enter full-screen Focus mode and use its work/break timer. Timer lengths can
  be adjusted in Settings, and Scribe keeps a local focus-time history.
- View a weekly summary of your activity.

> Browser reminders run only while Scribe is open in a tab or installed app.
> For an alert when Scribe is closed, export the task to your calendar.

### Handwritten PDF import

With a Sarvam Doc AI API key configured on the server, Scribe can convert an
English handwritten PDF into Markdown. Review and edit the generated
transcription before saving it as a note. Labels are optional.

- The PDF is sent to the Scribe server, which calls Sarvam Doc AI and returns
  the extracted Markdown.
- The Sarvam API key stays on the server; it is not included in browser code.
- The server accepts PDFs up to 25 MB.
- PDF import requires the Node server and a valid `SARVAM_API_KEY`. The rest
  of Scribe works without the AI service.

### Recovery, backup, and appearance

- Deleted notes and tasks go to Recently deleted, where they can be restored
  for 30 days.
- Export a complete backup as a JSON file, copy it as text, or restore a
  backup later.
- Switch between light and dark themes.
- Use the responsive layout on desktop and mobile. Scribe can be installed as
  a progressive web app when served over HTTPS (or on localhost).

## Run locally

Scribe needs Node.js 18 or newer to run its included server. No package
installation or build command is required.

1. Clone or download this repository.
2. (Optional) To enable handwritten PDF import, create a `.env` file in the
   project root:

   ```dotenv
   SARVAM_API_KEY=your_sarvam_api_key
   ```

3. Start the server:

   ```sh
   node server.js
   ```

4. Visit <http://localhost:8000>.

You can also open `index.html` directly or host the static files for regular
notes and tasks. The Node server is required for the `/api/digitise` endpoint
used by PDF import.

## Deploy to Render

Scribe can be deployed as a Render Web Service:

1. Push the project to a Git repository and connect it to a new **Web Service**
   in Render.
2. Set the start command to:

   ```sh
   node server.js
   ```

3. Add `SARVAM_API_KEY` under the service's **Environment** settings if you
   want PDF import. Do not commit `.env` or put the key in frontend files.
4. Deploy and open the HTTPS URL provided by Render.

There is no build step. The server listens on the `PORT` value supplied by
the host, or port `8000` when running locally.

## Data and privacy

Notes, tasks, tags, preferences, and focus history are stored in the browser
on the device where Scribe is used. They are not automatically uploaded,
account-synced, or shared between devices. Clearing that browser's site data
can erase the local copy, so make backups regularly.

For handwritten PDF conversion, the selected PDF is sent to your Scribe
server and then to Sarvam Doc AI for processing. Keep the API key in the
server's environment or its untracked `.env` file.

## Keyboard shortcuts

| Shortcut | Action |
| --- | --- |
| `/` | Search |
| `Alt+N` | Create a note |
| `Ctrl+B` / `Ctrl+I` | Bold / italic |
| `Ctrl+K` | Add a link |
| `Ctrl+Enter` | Toggle a checklist item |
| `Ctrl+Z` | Undo (including task changes) |
| `Ctrl+Shift+Z` | Redo task changes |
| `Alt+F` | Enter or leave Focus mode |
| `Alt+W` | Open the weekly summary |
| `Alt+C` | Open the task calendar |
| `Ctrl+\` | Hide or show the sidebar |
| `?` or `Ctrl+/` | Show the shortcut reference |

Use `Cmd` in place of `Ctrl` on macOS. In task lists, use the arrow keys to
move, `Enter` to complete, `Space` to select, `e` to edit, and `Delete` to
remove a task. `Ctrl`-click or `Shift`-click selects multiple tasks; right
click or long-press opens a task menu.

## Project files

- `index.html` — app structure and dialogs
- `styles.css` — layout, themes, and animations
- `js/storage.js` — browser storage, preferences, and focus history
- `js/editor.js` — rich text and Markdown editor
- `js/app.js` — notes, tags, tasks, reminders, calendar, backup, and app UI
- `js/timer.js` — Focus timer
- `js/motion.js` — interface motion
- `js/sarvam.js` — PDF upload, conversion status, review, and save flow
- `js/ripple.js` — button click ripples
- `server.js` — static web server and private Sarvam Doc AI proxy
- `sw.js` — service worker for offline/PWA support

# Scribe

A notes and to-do app in plain HTML, CSS and JavaScript. No libraries, no build step.

## Run it

Set `SARVAM_API_KEY` in `.env`, then run the built-in Node server (Node 18+):

    node server.js

Visit http://localhost:8000. The server keeps the Sarvam key out of browser code and proxies handwritten PDF digitisation. Opening `index.html` or hosting only the static files still works for regular notes, but PDF import requires this server.

## Files

- `index.html`  page structure
- `styles.css`  layout and light/dark colours
- `js/storage.js`  cookies (preferences) and localStorage (notes, tasks)
- `js/editor.js`   the Markdown editor
- `js/app.js`      sidebar, search, tags, pins, to-dos, backup
- `js/sarvam.js`   handwritten PDF conversion and review-before-save flow
- `js/ripple.js`   click ripples for buttons
- `server.js`   local web server and private Sarvam Doc AI proxy

## Shortcuts

`/` search, `Alt+N` new note, `Ctrl+B` / `Ctrl+I` / `Ctrl+K` bold, italic, link,
`Ctrl+Enter` tick a checklist item, `Ctrl+Z` undo. Ctrl+click opens a link.
Use Cmd in place of Ctrl on a Mac.

More: `/` in a note opens the insert menu, `Tab` / `Shift+Tab` indent lists,
`Alt+F` focus mode, `Esc` leaves it. Focus mode goes full screen and has a timer: 25/5 by default, a longer break after every fourth round, and your own lengths under Settings. Deleted items are kept for 30 days.

Focus mode works from every screen (the sidebar is under **Menu**). Press `?` or `Ctrl+/` for all shortcuts and `Alt+W` for the weekly summary. Tasks can be linked to notes from either side. `Alt+C` shows tasks on a calendar, `Ctrl+Z` undoes task changes, and each dated task can remind you early.

Offline use and "Add to home screen" need the folder served over https
(or http://localhost). `sw.js`, `manifest.webmanifest` and the icons handle that.

Reminders fire while Scribe is open (a tab, or the installed app). There is no
server, so nothing can wake it once closed: use "+ Calendar" on a task for that.

Tasks by keyboard: arrows move, `Enter` ticks, `Space` selects, `e` edits, `Delete` removes.
`Ctrl+Click` / `Shift+Click` select several. Right-click or long-press for a menu.
`Ctrl+\` hides the sidebar. `js/motion.js` holds the animations.

# Waypoint

A local study app: set learning goals, split them into small tasks, focus with
pomodoros, earn XP and streaks, annotate as you go, and talk to **Claude** to
generate and reshape your learning paths — using your **Claude Code login, no
API key**.

Everything is plain markdown on your disk, so you can edit it by hand, in
Obsidian, or with Claude Code directly. The app updates live.

## Run it

Needs Node 20+ and [Claude Code](https://claude.com/claude-code) installed and
logged in (run `claude` once in a terminal).

```bash
npm start
```

Open http://localhost:4321. No `npm install` needed: there are no dependencies.

On first run, `data/` is created from `seed/` and turned into its own git repo.
Every Claude turn is committed there, and app edits are committed within 30 s,
so you can always roll back. `data/` is git-ignored by this repo, so your
personal notes stay out of the code repo. To keep your data somewhere else:

```bash
WAYPOINT_DATA=~/Documents/study npm start
```

## What's in it

- **Learning paths**: modules → tasks → subtasks, with time estimates (`~15m`)
  and size tags (`#easy` `#short` `#deep`).
- **Three views** per path: checklist, a roadmap trail, and a Todo/Doing/Done board.
- **Annotations** on any task or module, saved as `>` lines in the markdown.
- **Today page** with one-click *Start session* (picks your next task and
  starts the timer), Continue / Next up / Quick wins, and a *This week* summary
  with a weekly review by Claude.
- **Pomodoro timer** that can be attached to a task, and logs focus time.
- **XP, levels, streaks, badges, and a daily goal**, all calculated from your
  files, so tasks Claude ticks off count too.
- **Learnings journal** (`data/learnings.md`), with spaced review: learnings
  come back on Today after 1, 3, 7, 14, 30 and 60 days ("Still clear" / "Quiz me").
- **Undo** for deleted tasks, notes and paths.
- **Claude coach panel**: "make me a path for X", "break this task down",
  "plan my hour", "quiz me". Claude edits the files and the app refreshes.

## How it's built

| Layer | Built with | Where |
| --- | --- | --- |
| Mac app | Swift + SwiftUI, built with Swift Package Manager (no Xcode project) | `mac/` |
| Server | Node.js with **zero dependencies** (built-in `http`, `fs`, `child_process`) | `server.js`, `lib/` |
| Interface | Plain HTML, CSS and JavaScript; no framework, no build step | `public/` |
| Data | Markdown files + one JSON file, versioned with git | your data folder |
| Claude | The `claude` CLI, logged in with your subscription | `lib/claude.js` |
| Tests | Node's built-in test runner | `test/` |

How the pieces fit together:

1. **The Mac app is a thin shell.** It starts the Node server in the
   background on `localhost:4321` and shows the interface in a native web view.
   It owns what has to feel native: the menu-bar timer, notifications and
   sound, the Dock badge, global shortcuts and launch at login. The page and
   Swift talk over a small message bridge (timer state one way, Start / Pause /
   Skip the other). Quitting the app stops the server.
2. **Your files are the database.** Each learning path is a markdown file. When
   you tick a task, the server edits that one line. Learnings are lines in
   `learnings.md`; pomodoro sessions and settings are in `progress.json`. XP,
   levels, streaks and badges are never stored: they are recalculated from the
   files on every request (`lib/stats.js`).
3. **Live updates both ways.** The server watches the data folder and pushes
   changes to the page over Server-Sent Events, so edits made by hand or by
   Claude show up immediately.
4. **Claude edits the files directly** (details below).
5. **History is built in.** The data folder is its own git repository, so any
   earlier version can be recovered.
6. **Every input is validated** at the server boundary (`lib/validate.js`), so
   bad values get a readable error instead of corrupting your files.

Why this design: your data stays readable and yours even without the app;
there is nothing to `npm install` that can break; the same interface runs in a
browser (`npm start`) or in the Mac app; and Claude gets real file tools in a
safe folder with no API billing.

## How the Claude part works

The server runs the `claude` CLI in headless mode (`claude -p`, streaming JSON)
with its working directory set to `data/`. That means:

- It bills against your Claude subscription, not Console API credits.
  `ANTHROPIC_API_KEY` is removed from the child process on purpose.
- Claude can only use Read/Write/Edit/Glob/Grep plus web search/fetch. It runs
  with `--restricted`, so file tools can't leave the data folder, there is no
  shell, and your own Claude Code settings and MCP servers are not loaded.
  This needs a current Claude Code (`claude update`).
- It follows `data/CLAUDE.md`, which documents the file format.
- The server only answers its own page: requests from other websites or host
  names are refused (`lib/guard.js`).
- The model defaults to **Sonnet** to save usage; change it in Settings.
- The conversation is resumed across messages until you click *New chat*.

You can also skip the app and run `claude` inside `data/` yourself. The app
picks up the changes live.

## File format (short version)

```md
---
title: Learn Rust
goal: Build a small CLI by February
---

## 1. Setup
> a note on the module

- [ ] Install rustup ~10m #easy
- [/] Read Rust Book ch. 1 ~25m #short [book](https://doc.rust-lang.org/book/)
  > a note on the task
  - [ ] a subtask ~5m #easy
- [x] Watch intro talk ~20m #short ✓2026-12-20 🍅1
```

Full spec: [`seed/CLAUDE.md`](seed/CLAUDE.md).

## XP

| Action | XP |
| --- | --- |
| `#easy` task | 10 |
| `#short` task | 15 |
| untagged task | 20 |
| `#deep` task | 40 |
| 25-min pomodoro | 25 |
| learning logged | 5 |
| path completed | 150 |

Level *L* starts at 50·L·(L−1) XP (100, 300, 600, 1000, …). A day counts
toward your streak if you do anything that earns XP.

## Mac app

A native SwiftUI wrapper so you never open a browser tab. It bundles and runs
the server itself, shows the web UI in a native window, puts the pomodoro
countdown in the menu bar, sends real notifications, can launch at login, and
has global shortcuts (⌥⌘W show/hide, ⌥⌘P start/pause the timer). The menu-bar
panel can also *Start next task* without opening the window, and the Dock
badge shows the minutes left.

```bash
npm run mac                  # build, install to ~/Applications, open
bash mac/build.sh            # just build mac/build/Waypoint.app
```

Needs the Swift command-line tools (no Xcode project) and Node on your login
PATH (`brew install node`). The app attaches to an already-running
`npm start` server on the same port if there is one. Settings live in
`defaults` under `local.waypoint.Waypoint` (`port`, `dataDir`); change the data
folder from Settings or the menu-bar panel. Logs are in `~/Library/Logs/Waypoint/`
(`app.log` for the app, `server.log` for the server).

macOS protects Desktop, Documents and Downloads. Because each local build gets
a new ad-hoc signature, macOS may ask again for access to a data folder there
after a rebuild; allow it. Closing the window keeps the timer
running in the menu bar; quit from the menu bar panel or ⌘Q.

## Tests

```bash
npm test
```

Covers the markdown parser and edits, XP / streak / level math, input
validation, and the HTTP API (started against a throwaway data folder). The
tests run before every `npm run mac` build (a failure stops the build;
`SKIP_TESTS=1` overrides) and on every push via GitHub Actions, which also
compiles the Mac app.

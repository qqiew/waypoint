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
- **Pomodoro timer** that can be attached to a task, and logs focus time.
- **XP, levels, streaks, badges, and a daily goal**, all calculated from your
  files, so tasks Claude ticks off count too.
- **Learnings journal** (`data/learnings.md`).
- **Claude coach panel**: "make me a path for X", "break this task down",
  "plan my hour", "quiz me". Claude edits the files and the app refreshes.

## How the Claude part works

The server runs the `claude` CLI in headless mode (`claude -p`, streaming JSON)
with its working directory set to `data/`. That means:

- It bills against your Claude subscription, not Console API credits.
  `ANTHROPIC_API_KEY` is removed from the child process on purpose.
- Claude can only use Read/Write/Edit/Glob/Grep plus web search/fetch. Bash is off.
- It follows `data/CLAUDE.md`, which documents the file format.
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
has global shortcuts (⌥⌘W show/hide, ⌥⌘P start/pause the timer).

```bash
npm run mac                  # build, install to ~/Applications, open
bash mac/build.sh            # just build mac/build/Waypoint.app
```

Needs the Swift command-line tools (no Xcode project) and Node on your login
PATH (`brew install node`). The app attaches to an already-running
`npm start` server on the same port if there is one. Settings live in
`defaults` under `local.waypoint.Waypoint` (`port`, `dataDir`); the server log
is `~/Library/Logs/Waypoint/server.log`. Closing the window keeps the timer
running in the menu bar; quit from the menu bar panel or ⌘Q.

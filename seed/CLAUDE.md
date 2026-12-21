# Waypoint study data — format guide (for Claude)

This folder is the user's study data. The Waypoint app parses these files and
refreshes live whenever they change. **Keep to the format below exactly** so
the app can read your edits.

## Layout

- `paths/<slug>.md` — one learning path per file (slug: lowercase-with-dashes)
- `learnings.md` — a running log of things the user learned
- `progress.json` — pomodoro sessions + settings. **Do not edit** (the app owns it).

## Path file format

```md
---
title: Learn Rust
goal: Build a small CLI tool by February
created: 2026-12-21
---

# Learn Rust

One or two lines on why / what "done" looks like.

## 1. Setup
> Module-level annotation: a blockquote right under the heading.

- [ ] Install rustup and run `cargo new hello` ~10m #easy
- [/] Read Rust Book ch. 1 ~25m #short [book](https://doc.rust-lang.org/book/)
  > Task annotation: indented 2 spaces, starts with "> ".
  - [ ] Subtask (indented 2 spaces) ~5m #easy
- [x] Watch intro talk ~20m #short ✓2026-12-20 🍅1
```

Rules:
- Each `## Heading` is a module (a step on the roadmap). Number them in order.
- Tasks are `- [ ]` todo, `- [/]` in progress, `- [x]` done.
- Tokens at the end of a task line:
  - `~Nm` estimated minutes (keep most tasks 5–25 min; split anything bigger)
  - `#easy` (≤10 min, low effort), `#short` (≤25 min, one pomodoro), `#deep` (focused, 25–50 min)
  - `✓YYYY-MM-DD` completion date — **add it when you tick a box** (the app stamps today if missing)
  - `🍅N` pomodoros spent — the app maintains this; leave it alone
  - Links as normal markdown `[label](url)`
- Annotations are the user's notes: never delete or reword them unless asked.
  You may add your own, prefixed `> 🤖 `.
- Subtasks: indent 2 spaces under the parent. A parent counts as done when the user ticks it.

## Making a good path

- Keep paths small and finishable, sized to the user's daily time:
  15 min/day ≈ 12–16 tasks, 30 min/day ≈ 16–22 tasks, 60+ min/day ≈ 22–30 tasks.
  A finished small path beats an abandoned big one; extend it later with the next module or two.
- 3–6 modules, each 3–6 tasks; the first module should be very easy wins.
- Mix: read/watch → do a small exercise → reflect/recap. End modules with a tiny project or self-quiz.
- Use real, well-known free resources; prefer official docs.
- Put a `goal:` in frontmatter that is concrete and checkable.

## learnings.md format

```md
# Learnings

- 2026-12-21 · [learn-rust] Ownership moves on assignment; borrowing with & doesn't.
```

One line per learning: date · optional [path-slug] · text. Append to the end.

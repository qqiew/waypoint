// Bridge to the local Claude Code CLI (`claude -p`). Uses your Claude
// subscription login — no Console API key. Claude runs in restricted mode with
// its working directory set to the data folder, so its file tools can't reach
// anything outside it.
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { today } from './md.js';

let current = null; // running child process

export function isBusy() {
  return !!current;
}

export function stop() {
  if (current) current.kill('SIGTERM');
}

function systemPrompt(cwd, ctx) {
  // Restricted mode doesn't load CLAUDE.md by itself, so pass the format guide along.
  let guide = '';
  try { guide = readFileSync(path.join(cwd, 'CLAUDE.md'), 'utf8'); } catch {}
  return [
    'You are the study coach built into "Waypoint", a local learning-path app.',
    `Today is ${today()}.`,
    'Your working directory is the user\'s study data folder. Its CLAUDE.md, included below, documents the file formats — follow them exactly so the app can parse your edits.',
    'The app watches these files and refreshes live, so when the user asks you to create, change, split or tick off anything, edit the files directly instead of only describing the change.',
    'Prefer small, concrete tasks (5–25 min) tagged #easy / #short / #deep with ~Nm estimates. Keep chat replies short and friendly; use markdown.',
    ctx?.slug ? `The user is currently looking at paths/${ctx.slug}.md.` : '',
    ctx?.extra || '',
    guide && `\n--- CLAUDE.md ---\n${guide}`,
  ]
    .filter(Boolean)
    .join('\n');
}

function describeTool(name, input = {}) {
  const f = input.file_path || input.path || input.pattern || input.url || input.query || '';
  const short = /^https?:/.test(f) ? String(f) : String(f).split('/').slice(-2).join('/');
  return { name, detail: short.length > 80 ? short.slice(0, 77) + '…' : short };
}

/**
 * Runs one chat turn. `send(event)` is called with {t:'text'|'tool'|'session'|'done'|'error', ...}.
 * Returns a promise resolving to the session id.
 */
export function chat({ message, sessionId, cwd, ctx, model }, send) {
  if (current) throw new Error('Claude is still working on the previous message.');
  const args = [
    '-p',
    '--output-format', 'stream-json',
    '--verbose',
    '--include-partial-messages',
    // Confines file tools to cwd, and ignores your own settings and MCP servers
    // so nothing there can widen what the coach is allowed to do.
    '--restricted',
    '--strict-mcp-config',
    '--tools', 'Read,Write,Edit,Glob,Grep,WebSearch,WebFetch',
    '--allowedTools', 'WebSearch,WebFetch',
    '--permission-mode', 'acceptEdits',
    '--append-system-prompt', systemPrompt(cwd, ctx),
  ];
  if (model) args.push('--model', model);
  if (sessionId) args.push('--resume', sessionId);

  const env = { ...process.env };
  delete env.ANTHROPIC_API_KEY; // make sure the subscription login is used, never Console billing

  return new Promise((resolve) => {
    const child = spawn('claude', args, { cwd, env, stdio: ['pipe', 'pipe', 'pipe'] });
    current = child;
    let buf = '';
    let sid = sessionId || null;
    let stderr = '';
    let sawText = false;

    child.stdin.end(message);
    child.stderr.on('data', (d) => (stderr += d));
    child.stdout.on('data', (chunk) => {
      buf += chunk;
      let nl;
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (!line) continue;
        let ev;
        try {
          ev = JSON.parse(line);
        } catch {
          continue;
        }
        if (ev.session_id && ev.session_id !== sid) {
          sid = ev.session_id;
          send({ t: 'session', id: sid });
        }
        if (ev.type === 'stream_event') {
          const e = ev.event;
          if (e?.type === 'content_block_delta' && e.delta?.type === 'text_delta') {
            sawText = true;
            send({ t: 'text', v: e.delta.text });
          } else if (e?.type === 'message_start' && sawText) {
            send({ t: 'text', v: '\n\n' });
          }
        } else if (ev.type === 'assistant') {
          for (const c of ev.message?.content || []) {
            if (c.type === 'tool_use') send({ t: 'tool', ...describeTool(c.name, c.input) });
          }
        } else if (ev.type === 'result') {
          const u = ev.usage || {};
          send({ t: 'usage', input: (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0), output: u.output_tokens || 0, cost: ev.total_cost_usd || 0, ms: ev.duration_ms || 0, turns: ev.num_turns || 0 });
          if (ev.is_error) send({ t: 'error', v: ev.result || 'Claude returned an error.' });
          else if (!sawText && ev.result) send({ t: 'text', v: ev.result });
        }
      }
    });
    child.on('error', (err) => {
      send({ t: 'error', v: err.code === 'ENOENT' ? 'The `claude` CLI was not found on PATH. Install Claude Code and log in with `claude` once.' : String(err) });
    });
    child.on('close', (code) => {
      current = null;
      if (code && code !== 0 && code !== 143) {
        const hint = /unknown option/i.test(stderr) ? ' Update Claude Code with `claude update`.'
          : /login|auth/i.test(stderr) ? ' Run `claude` in a terminal once to log in.' : '';
        send({ t: 'error', v: (stderr.trim().split('\n').slice(-3).join('\n') || `claude exited with code ${code}`) + hint });
      }
      send({ t: 'done' });
      resolve(sid);
    });
  });
}

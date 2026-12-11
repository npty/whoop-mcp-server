import { createHash } from 'node:crypto';
import type { Response } from 'express';
import type { Config } from './config.js';
import { escapeHtml } from './auth/login-page.js';
import { COPY_SCRIPT } from './first-run-page.js';

const REPO = 'https://github.com/yuridivonis/whoop-mcp-server';

// Inline SVG: the page's policy allows no images or fonts. The project's icon (docs/icon.svg).
const MARK = '<svg viewBox="0 0 512 512" aria-hidden="true"><path d="M332 118a164 164 0 1 0 0 276" fill="none" stroke="#6366f1" stroke-width="44" stroke-linecap="round"/><path d="M150 256h50l34-74 60 148 34-74h120" fill="none" stroke="#6366f1" stroke-width="44" stroke-linecap="round" stroke-linejoin="round"/></svg>';

const CSS = `
  :root {
    color-scheme: light;
    --bg: #f3f4f8; --card: #ffffff; --text: #111827; --muted: #5b6475; --faint: #667085; --border: #e2e5ee;
    --accent: #4f46e5; --accent-strong: #4338ca; --on-accent: #ffffff; --accent-soft: #eef0ff; --track: #e6e8f1; --field: #ffffff;
    --deep: #3730a3; --rem: #6366f1; --light: #a5b4fc; --awake: #d3d6e0;
    --good: #15803d; --mid: #b45309; --low: #b42318; --none: #667085; --error-bg: #fdecec; --error: #b42318;
    --shadow: 0 1px 2px rgba(17,24,39,.04), 0 12px 32px rgba(17,24,39,.08);
  }
  @media (prefers-color-scheme: dark) {
    :root {
      color-scheme: dark;
      --bg: #0a0c11; --card: #13161e; --text: #eceff5; --muted: #a0a8b8; --faint: #8892a6; --border: #252a36;
      --accent: #8e8cff; --accent-strong: #a9a7ff; --on-accent: #0a0c11; --accent-soft: #1e2140; --track: #252a36; --field: #0e1118;
      --deep: #a9a7ff; --rem: #7573e6; --light: #46469e; --awake: #4a5164;
      --good: #4ade80; --mid: #fbbf24; --low: #fca5a5; --none: #8892a6; --error-bg: #3a1414; --error: #fca5a5; --shadow: none;
    }
  }
  * { box-sizing: border-box; margin: 0; }
  body { font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; background: var(--bg); color: var(--text); -webkit-font-smoothing: antialiased; padding: 28px 16px 40px; line-height: 1.5; font-variant-numeric: tabular-nums; }
  .wrap { max-width: 880px; margin: 0 auto; display: flex; flex-direction: column; gap: 16px; }
  .card { background: var(--card); border: 1px solid var(--border); border-radius: 20px; padding: 28px; box-shadow: var(--shadow); min-width: 0; }
  h1 { font-size: 1.5rem; line-height: 1.25; letter-spacing: -.02em; font-weight: 700; text-wrap: balance; overflow-wrap: anywhere; }
  h2 { font-size: 1rem; font-weight: 700; letter-spacing: -.01em; }
  h3.sub { font-size: .78rem; font-weight: 700; letter-spacing: .06em; text-transform: uppercase; color: var(--faint); margin: 22px 0 10px; }
  .eyebrow { font-size: .72rem; font-weight: 700; letter-spacing: .06em; text-transform: uppercase; color: var(--accent-strong); }
  .muted { color: var(--muted); }
  code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: .85em; }
  a { color: var(--accent-strong); }
  button:focus-visible, a:focus-visible, input:focus-visible, summary:focus-visible { outline: 3px solid var(--accent); outline-offset: 2px; }

  header { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 0 4px; }
  .brand { display: flex; align-items: center; gap: 10px; color: var(--muted); font-size: .9rem; font-weight: 600; }
  .mark { display: grid; place-items: center; width: 32px; height: 32px; border-radius: 9px; background: #0a0c11; }
  .mark svg { width: 26px; height: 26px; }
  .live { display: inline-flex; align-items: center; gap: 8px; font-size: .82rem; font-weight: 600; color: var(--muted); }
  .live i { width: 8px; height: 8px; border-radius: 50%; background: var(--good); box-shadow: 0 0 0 4px color-mix(in srgb, var(--good) 20%, transparent); }
  .link { font: inherit; font-size: .82rem; font-weight: 600; color: var(--muted); background: none; border: 0; padding: 4px 0; cursor: pointer; text-decoration: underline; }
  header form { display: flex; align-items: center; gap: 16px; }

  .last { display: grid; grid-template-columns: 232px 1fr; gap: 32px; align-items: center; }
  .last-head { grid-column: 1 / -1; display: flex; justify-content: space-between; align-items: baseline; gap: 12px; flex-wrap: wrap; }
  .last-head h1 { margin-top: 4px; }
  .when { color: var(--muted); font-size: .9rem; }
  .ring-big { position: relative; width: 232px; height: 232px; }
  .ring-big svg { width: 100%; height: 100%; display: block; }
  .ring-center { position: absolute; inset: 0; display: grid; place-content: center; text-align: center; padding: 0 28px; }
  .ring-center strong { font-size: 2.1rem; letter-spacing: -.03em; line-height: 1.1; }
  .ring-center span { color: var(--muted); font-size: .82rem; margin-top: 4px; }
  .side { display: flex; flex-direction: column; gap: 22px; min-width: 0; }
  .minis { display: grid; grid-template-columns: repeat(3, 1fr); gap: 12px; }
  .mini { display: flex; align-items: center; gap: 12px; min-width: 0; }
  .mini svg { width: 56px; height: 56px; flex: none; }
  .mini b { display: block; font-size: 1.15rem; letter-spacing: -.02em; line-height: 1.2; }
  .mini span { display: block; color: var(--muted); font-size: .78rem; }
  .split { display: flex; height: 14px; border-radius: 999px; overflow: hidden; gap: 2px; }
  .split span { display: block; min-width: 3px; }
  .legend { list-style: none; padding: 0; display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; margin-top: 12px; }
  .legend li { min-width: 0; font-size: .78rem; color: var(--muted); }
  .legend b { display: block; color: var(--text); font-size: 1rem; letter-spacing: -.01em; }
  .legend i { display: inline-block; width: 8px; height: 8px; border-radius: 50%; margin-right: 6px; }
  .facts { display: flex; flex-wrap: wrap; gap: 6px; list-style: none; padding: 0; }
  .facts li { background: var(--accent-soft); color: var(--accent-strong); border-radius: 999px; padding: 5px 11px; font-size: .8rem; font-weight: 600; }

  .sec-head { display: flex; justify-content: space-between; align-items: baseline; gap: 12px; flex-wrap: wrap; }
  .sec-head p { color: var(--muted); font-size: .85rem; }
  .chart { margin-top: 18px; }
  .chart svg { width: 100%; height: auto; display: block; overflow: visible; }
  .chart text { fill: var(--faint); font-size: 11px; font-family: system-ui, sans-serif; }
  .chart text.gap { font-size: 10px; }
  .chart .grid { stroke: var(--border); stroke-width: 1; }
  .chart .need { stroke: var(--text); stroke-width: 2; stroke-linecap: round; }
  .key { display: flex; flex-wrap: wrap; gap: 14px; margin-top: 12px; font-size: .78rem; color: var(--muted); list-style: none; padding: 0; }
  .key i { display: inline-block; width: 10px; height: 10px; border-radius: 3px; margin-right: 6px; vertical-align: -1px; }
  .key i.tick { width: 14px; height: 2px; border-radius: 2px; background: var(--text); vertical-align: 3px; }
  .avgs { display: grid; grid-template-columns: repeat(auto-fit, minmax(120px, 1fr)); gap: 12px; }
  .avg { border: 1px solid var(--border); border-radius: 14px; padding: 12px 14px; }
  .avg span { display: block; color: var(--muted); font-size: .78rem; }
  .avg b { font-size: 1.2rem; letter-spacing: -.02em; }

  .scroll { overflow-x: auto; margin-top: 14px; border: 1px solid var(--border); border-radius: 14px; }
  table { border-collapse: collapse; width: 100%; font-size: .82rem; }
  th, td { padding: 9px 12px; text-align: right; white-space: nowrap; border-bottom: 1px solid var(--border); }
  th:first-child, td:first-child { text-align: left; position: sticky; left: 0; background: var(--card); }
  th { color: var(--muted); font-weight: 600; font-size: .74rem; background: var(--card); }
  tbody tr:last-child td { border-bottom: 0; }
  td.good { color: var(--good); } td.mid { color: var(--mid); } td.low { color: var(--low); }
  td b { font-weight: 600; }
  .note { color: var(--faint); font-size: .78rem; margin-top: 10px; }
  details { margin-top: 16px; border-top: 1px solid var(--border); padding-top: 14px; }
  summary { cursor: pointer; font-weight: 600; font-size: .92rem; }

  .gate { display: flex; flex-direction: column; gap: 14px; max-width: 100%; }
  .gate form { display: flex; gap: 8px; flex-wrap: wrap; }
  .gate input { flex: 1 1 220px; min-width: 0; height: 46px; padding: 0 14px; font: inherit; color: inherit; background: var(--field); border: 1px solid var(--faint); border-radius: 12px; }
  .gate button, button.copy { font: inherit; font-size: .9rem; font-weight: 600; border: 0; border-radius: 12px; padding: 0 20px; height: 46px; background: var(--accent); color: var(--on-accent); cursor: pointer; }
  .gate button:hover, button.copy:hover { background: var(--accent-strong); }
  .error { background: var(--error-bg); color: var(--error); border-radius: 10px; padding: 10px 14px; font-size: .9rem; }

  .connect { display: flex; flex-direction: column; gap: 20px; }
  .box { display: flex; align-items: center; gap: 8px; background: var(--bg); border: 1px solid var(--border); border-radius: 12px; padding: 6px 6px 6px 14px; }
  .box code { flex: 1; min-width: 0; overflow-x: auto; white-space: nowrap; font-size: .9rem; padding: 6px 0; -webkit-user-select: all; user-select: all; }
  button.copy { height: 38px; padding: 0 16px; border-radius: 9px; font-size: .85rem; flex: none; }
  .steps { display: grid; grid-template-columns: repeat(3, 1fr); gap: 12px; list-style: none; padding: 0; counter-reset: s; }
  .steps li { counter-increment: s; border: 1px solid var(--border); border-radius: 14px; padding: 16px; display: flex; flex-direction: column; gap: 8px; min-width: 0; }
  .steps li::before { content: counter(s); width: 24px; height: 24px; border-radius: 50%; display: grid; place-items: center; font-size: .78rem; font-weight: 700; border: 2px solid var(--accent); color: var(--accent-strong); }
  .steps h3, .app h3 { font-size: .95rem; }
  .steps p, .app p { font-size: .85rem; color: var(--muted); overflow-wrap: anywhere; }
  .steps code, .app code { background: var(--accent-soft); color: var(--accent-strong); border-radius: 6px; padding: 2px 6px; overflow-wrap: anywhere; }
  .apps { display: grid; grid-template-columns: repeat(3, 1fr); gap: 12px; }
  .app { background: var(--bg); border-radius: 14px; padding: 14px 16px; min-width: 0; }
  .app h3 { font-size: .85rem; margin-bottom: 4px; }
  .privacy { color: var(--muted); font-size: .8rem; }

  footer { color: var(--faint); font-size: .78rem; padding: 4px 4px 0; display: flex; flex-wrap: wrap; gap: 4px 16px; justify-content: space-between; }
  .sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
  @media (max-width: 720px) {
    .card { padding: 20px; }
    .last { grid-template-columns: 1fr; justify-items: center; gap: 24px; }
    .side { width: 100%; }
    .minis, .steps, .apps { grid-template-columns: 1fr; }
    .legend { grid-template-columns: repeat(2, 1fr); }
  }
`;

export interface HomeOptions {
	config: Pick<Config, 'publicUrl'>;
	/** The signed-in owner's sleep cards, already built; absent for everyone else. */
	sleep?: string;
	/** Why the sleep couldn't be shown to a signed-in owner, in words. */
	sleepProblem?: string;
	/** Shown above the password field after a wrong password. */
	signInError?: string;
}

function gate(error: string | undefined): string {
	return `<section class="card gate" aria-labelledby="gate-title">
    <div><div class="eyebrow">Your sleep</div><h1 id="gate-title">Sign in to see it</h1></div>
    <p class="muted">Use the server password, the same <code>MCP_AUTH_PASSWORD</code> your AI apps ask for.</p>
    ${error ? `<div class="error" role="alert">${escapeHtml(error)}</div>` : ''}
    <form method="POST" action="/sign-in">
      <label class="sr" for="password">Server password</label>
      <input type="password" id="password" name="password" required autocomplete="current-password" placeholder="Server password">
      <button type="submit">Sign in</button>
    </form>
  </section>`;
}

function connect(mcpUrl: string): string {
	const url = escapeHtml(mcpUrl);
	return `<section class="card connect" aria-labelledby="connect-title">
    <div><div class="eyebrow">Connect</div><h2 id="connect-title" style="font-size:1.25rem;margin-top:4px">Ask your AI about your sleep</h2></div>
    <div class="box"><code>${url}</code><button class="copy" type="button" data-copy hidden aria-live="polite" aria-label="Copy the server address">Copy</button></div>
    <ol class="steps">
      <li><h3>Add the address</h3><p>Paste it as a custom connector in your AI app.</p></li>
      <li><h3>Sign in</h3><p>Enter your server password, tick the box to allow it.</p></li>
      <li><h3>Ask</h3><p>Try <code>How did I sleep last night?</code> The first answer is a WHOOP link. Approve it once.</p></li>
    </ol>
    <div class="apps">
      <div class="app"><h3>Claude</h3><p>Customize → Connectors → <b>+</b> → Add custom connector.</p></div>
      <div class="app"><h3>ChatGPT</h3><p>Settings → Plugins → Add → Create MCP App. Choose OAuth.</p></div>
      <div class="app"><h3>Claude Code</h3><p><code>claude mcp add --transport http whoop ${url}</code></p></div>
    </div>
    <p class="privacy">WHOOP's terms forbid training AI on your data. Turn off <b>Help Improve our AI models</b> in Claude (Settings → Privacy) or <b>Improve the model for everyone</b> in ChatGPT (Settings → Data controls).</p>
  </section>`;
}

/**
 * The page at / once the WHOOP app is configured: sleep first, for the signed-in owner,
 * then how to connect an AI app.
 *
 * SECURITY: it's public. Everything before the sleep cards is built from the config alone,
 * and the cards are passed in only for a visitor holding a valid session (app.ts). It shows
 * addresses, never a secret, the version, the WHOOP connection, or where the server is hosted.
 */
export function renderHome({ config, sleep, sleepProblem, signInError }: HomeOptions): string {
	const signedIn = sleep !== undefined || sleepProblem !== undefined;
	const mcpUrl = new URL('/mcp', config.publicUrl).href;
	const middle = sleep !== undefined
		? sleep
		: sleepProblem !== undefined
			? `<section class="card"><div class="eyebrow">Your sleep</div><h1>No sleep to show yet</h1><p class="muted">${escapeHtml(sleepProblem)}</p></section>`
			: gate(signInError);
	return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<meta name="color-scheme" content="light dark">
<title>Whoop MCP Server</title>
<style>${CSS}</style>
</head>
<body>
<div class="wrap">
  <header>
    <div class="brand"><span class="mark">${MARK}</span>Whoop MCP Server</div>
    ${signedIn
		? '<form method="POST" action="/sign-out"><span class="live"><i></i>Server running</span><button class="link" type="submit">Sign out</button></form>'
		: '<span class="live"><i></i>Server running</span>'}
  </header>
  ${middle}
  ${connect(mcpUrl)}
  <footer>
    <span><a href="${REPO}" rel="noopener">Source</a> · <a href="${REPO}/blob/main/PRIVACY.md" rel="noopener">Privacy</a> · <a href="${REPO}/blob/main/SECURITY.md" rel="noopener">Security</a> · <a href="${REPO}/blob/main/docs/add-to-your-ai.md" rel="noopener">More apps</a></span>
    <span>Open source. Not affiliated with WHOOP.</span>
  </footer>
</div>
<script>${COPY_SCRIPT}</script>
</body>
</html>`;
}

/** Same headers as the other pages: never framed, never cached, and only the Copy script may run. */
export function sendHome(res: Response, html: string, status = 200): void {
	const hash = createHash('sha256').update(COPY_SCRIPT).digest('base64');
	res.setHeader('Content-Type', 'text/html; charset=utf-8');
	res.setHeader('Content-Security-Policy', `default-src 'none'; style-src 'unsafe-inline'; script-src 'sha256-${hash}'; frame-ancestors 'none'`);
	res.setHeader('X-Frame-Options', 'DENY');
	res.setHeader('Referrer-Policy', 'no-referrer');
	res.setHeader('Cache-Control', 'no-store');
	res.status(status).send(html);
}

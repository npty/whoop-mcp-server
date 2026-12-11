import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import type { WhoopSleep } from '@yuridivonis/whoop-client';
import { COPY_SCRIPT } from '../src/first-run-page.js';
import { HOME_COOKIE, issueSession, sessionValid } from '../src/home-session.js';
import { SERVER_VERSION } from '../src/tools.js';
import { PASSWORD, startTestServer, type TestServer } from './helpers.js';

const HOUR = 60 * 60 * 1000;
const midnight = (days: number): number => Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), new Date().getUTCDate()) + days * 24 * HOUR;

function sleep(overrides: Partial<WhoopSleep>, stages: { light: number; deep: number; rem: number }): WhoopSleep {
	const start = overrides.start as string;
	return {
		id: 'sleep', cycle_id: 1, user_id: 1, created_at: start, updated_at: start, start, end: start, timezone_offset: '+08:00', nap: false, score_state: 'SCORED',
		score: {
			stage_summary: {
				total_in_bed_time_milli: stages.light + stages.deep + stages.rem + 1_800_000, total_awake_time_milli: 1_800_000, total_no_data_time_milli: 0,
				total_light_sleep_time_milli: stages.light, total_slow_wave_sleep_time_milli: stages.deep, total_rem_sleep_time_milli: stages.rem, sleep_cycle_count: 5, disturbance_count: 3,
			},
			sleep_needed: { baseline_milli: 27_000_000, need_from_sleep_debt_milli: 0, need_from_recent_strain_milli: 0, need_from_recent_nap_milli: 0 },
			respiratory_rate: 13.2, sleep_performance_percentage: 95, sleep_consistency_percentage: 80, sleep_efficiency_percentage: 92,
		},
		...overrides,
	} as WhoopSleep;
}

async function get(server: TestServer, cookie?: string): Promise<{ res: Response; body: string }> {
	const res = await fetch(`${server.baseUrl}/`, { headers: cookie ? { Cookie: cookie } : {} });
	return { res, body: await res.text() };
}

function signInRequest(server: TestServer, password: string): Promise<Response> {
	return fetch(`${server.baseUrl}/sign-in`, {
		method: 'POST',
		headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
		body: new URLSearchParams({ password }),
		redirect: 'manual',
	});
}

/** The `name=value` part of a Set-Cookie header, as a browser would send it back. */
function cookieOf(res: Response): string {
	return (res.headers.get('set-cookie') ?? '').split(';')[0];
}

describe('the home page, before sign-in', () => {
	let server: TestServer;
	before(async () => {
		server = await startTestServer();
		// Records exist, but a visitor must never see them.
		const woke = midnight(-1) + 23 * HOUR;
		server.db.saveTokens({ access_token: 'whoop-access-token', refresh_token: 'whoop-refresh-token', expires_at: Date.now() + HOUR });
		server.whoop.records.sleeps.push(sleep({ id: 'night', start: new Date(midnight(-1) + 15.5 * HOUR).toISOString(), end: new Date(woke).toISOString() }, { light: 12_000_000, deep: 7_000_000, rem: 6_200_000 }));
	});
	after(() => server.close());

	it('shows how to connect and a sign-in, and no sleep', async () => {
		const { res, body } = await get(server);
		assert.equal(res.status, 200);
		assert.ok(body.includes('<h1 id="gate-title">Sign in to see it</h1>'));
		assert.ok(body.includes(`<code>${server.baseUrl}/mcp</code>`));
		assert.ok(body.includes('Customize → Connectors') && body.includes('Create MCP App'));
		assert.ok(body.includes(`claude mcp add --transport http whoop ${server.baseUrl}/mcp`));
		assert.ok(body.includes('<form method="POST" action="/sign-in">'));
		assert.doesNotMatch(body, /You slept|Every night|Last 14 nights/);
		assert.equal(server.whoop.requests.length, 0, 'a visitor never causes a WHOOP request');
	});

	it('reveals no secret, no version and no connection state', async () => {
		const { body } = await get(server);
		for (const secret of [PASSWORD, 'test-client-secret', 'test-client-id', SERVER_VERSION, 'whoop-access-token']) assert.ok(!body.includes(secret), secret);
		assert.doesNotMatch(body, /connected|RAILWAY/i);
	});

	it('allows only the Copy script, is never framed or cached, and asks not to be indexed', async () => {
		const { res, body } = await get(server);
		assert.equal(body.toLowerCase().split('<script').length - 1, 1);
		assert.ok(body.includes(`<script>${COPY_SCRIPT}</script>`));
		const hash = createHash('sha256').update(COPY_SCRIPT).digest('base64');
		assert.equal(res.headers.get('content-security-policy'), `default-src 'none'; style-src 'unsafe-inline'; script-src 'sha256-${hash}'; frame-ancestors 'none'`);
		assert.equal(res.headers.get('x-frame-options'), 'DENY');
		assert.equal(res.headers.get('cache-control'), 'no-store');
		assert.ok(body.includes('<meta name="robots" content="noindex">'));
		assert.doesNotMatch(body, /\son\w+="|javascript:/i);
	});

	it('is built from the config alone: the request changes nothing', async () => {
		const plain = (await get(server)).body;
		const res = await fetch(`${server.baseUrl}/?next=https://evil.example/<script>`, { headers: { Host: 'evil.example' } });
		assert.equal(await res.text(), plain);
	});

	it('ignores a forged or empty session cookie', async () => {
		for (const cookie of [`${HOME_COOKIE}=`, `${HOME_COOKIE}=v1.99999999999999.AAAA`, `${HOME_COOKIE}=${issueSession('another password', 'another generation')}`]) {
			const { body } = await get(server, cookie);
			assert.ok(body.includes('Sign in to see it'), cookie);
			assert.doesNotMatch(body, /You slept/);
		}
		assert.equal(server.whoop.requests.length, 0);
	});

	it('refuses a wrong password without a cookie, and says so', async () => {
		const res = await signInRequest(server, 'wrong password');
		assert.equal(res.status, 401);
		assert.equal(res.headers.get('set-cookie'), null);
		const body = await res.text();
		assert.ok(body.includes('Wrong password. Try again.'));
		assert.ok(!body.includes('wrong password'), 'the guess is not echoed');
		assert.equal((await signInRequest(server, '')).status, 401);
	});
});

describe('the home page, signed in', () => {
	let server: TestServer;
	before(async () => {
		server = await startTestServer();
		server.db.saveTokens({ access_token: 'whoop-access', refresh_token: 'whoop-refresh', expires_at: Date.now() + HOUR });
		const woke = midnight(-1) + 23 * HOUR; // 07:00 today in +08:00
		server.whoop.records.sleeps.push(
			sleep({ id: 'night', start: new Date(midnight(-1) + 15.5 * HOUR).toISOString(), end: new Date(woke).toISOString() }, { light: 12_000_000, deep: 7_000_000, rem: 6_200_000 }),
			// A one-hour nap at 09:00 the same local day: it counts toward that day's sleep.
			sleep({ id: 'nap', nap: true, start: new Date(woke + 2 * HOUR).toISOString(), end: new Date(woke + 3 * HOUR).toISOString() }, { light: 3_000_000, deep: 600_000, rem: 0 }),
		);
	});
	after(() => server.close());

	async function cookie(): Promise<string> {
		const res = await signInRequest(server, PASSWORD);
		assert.equal(res.status, 303);
		assert.equal(res.headers.get('location'), '/');
		const header = res.headers.get('set-cookie') ?? '';
		assert.match(header, /HttpOnly/);
		assert.match(header, /SameSite=Strict/);
		assert.doesNotMatch(header, /Secure/, 'the test server is http');
		assert.ok(!header.includes(PASSWORD));
		return cookieOf(res);
	}

	it('shows last night with the day\'s nap folded in, the chart and every table', async () => {
		const { res, body } = await get(server, await cookie());
		assert.equal(res.status, 200);
		assert.ok(body.includes('You slept 8h 00m'), 'night 7h 00m + nap 1h 00m');
		assert.ok(body.includes('Includes 1h 00m nap'));
		assert.ok(body.includes('of 7h 30m needed'));
		assert.ok(body.includes('Last 14 nights'));
		assert.ok(body.includes('<h2 id="data-title">Every night</h2>'));
		assert.ok(body.includes('<summary>Sleep need</summary>') && body.includes('<summary>Naps (1)</summary>'));
		assert.ok(body.includes('Sign out'));
		assert.ok(!body.includes('Sign in to see it'));
		assert.ok(body.includes(`<code>${server.baseUrl}/mcp</code>`), 'connect stays on the page');
	});

	it('keeps the night\'s scores and sleep need as WHOOP sent them', async () => {
		const { body } = await get(server, await cookie());
		assert.ok(body.includes('<b>95%</b><span>Performance</span>'));
		assert.ok(body.includes('<td class="good">95%</td>'));
		assert.ok(body.includes('<td><b>7h 30m</b></td>'), 'need = baseline only');
	});

	it('runs no script beyond Copy, and never caches', async () => {
		const { res, body } = await get(server, await cookie());
		assert.equal(body.toLowerCase().split('<script').length - 1, 1);
		assert.equal(res.headers.get('cache-control'), 'no-store');
	});

	it('signs out', async () => {
		const out = await fetch(`${server.baseUrl}/sign-out`, { method: 'POST', redirect: 'manual' });
		assert.equal(out.status, 303);
		assert.match(out.headers.get('set-cookie') ?? '', /Max-Age=0/);
	});

	it('limits failed password guesses', async () => {
		const limited = await startTestServer();
		try {
			const statuses: number[] = [];
			for (let i = 0; i < 12; i++) statuses.push((await signInRequest(limited, `guess ${i}`)).status);
			assert.equal(statuses.filter(s => s === 401).length, 10);
			assert.equal(statuses.at(-1), 429);
		} finally {
			await limited.close();
		}
	});
});

describe('the home page when WHOOP has nothing to show', () => {
	it('says so to a signed-in owner whose WHOOP account is not connected yet', async () => {
		const server = await startTestServer();
		try {
			const { body } = await get(server, cookieOf(await signInRequest(server, PASSWORD)));
			assert.ok(body.includes('No sleep to show yet'));
			assert.ok(body.includes('Sign out'));
		} finally {
			await server.close();
		}
	});

	it('says so when WHOOP has no sleep in the period', async () => {
		const server = await startTestServer();
		try {
			server.db.saveTokens({ access_token: 'whoop-access', refresh_token: 'whoop-refresh', expires_at: Date.now() + HOUR });
			const { body } = await get(server, cookieOf(await signInRequest(server, PASSWORD)));
			assert.ok(body.includes('No sleep in the last 14 days'));
		} finally {
			await server.close();
		}
	});

	it('shows the set-up walkthrough, and no sign-in, until the WHOOP app is configured', async () => {
		const server = await startTestServer({ env: { WHOOP_CLIENT_ID: '', WHOOP_CLIENT_SECRET: '' } });
		try {
			assert.ok((await get(server)).body.includes('<h1>Configure your MCP server</h1>'));
			const res = await signInRequest(server, PASSWORD);
			assert.equal(res.status, 303);
			assert.equal(res.headers.get('set-cookie'), null);
		} finally {
			await server.close();
		}
	});
});

describe('the home session', () => {
	it('is valid for the password and generation that issued it, until it expires', () => {
		const now = 1_000_000;
		const value = issueSession('pw', 'gen-1', now);
		assert.equal(sessionValid(value, 'pw', 'gen-1', now + 1000), true);
		assert.equal(sessionValid(value, 'pw', 'gen-1', now + 8 * 24 * HOUR), false, 'expired');
		assert.equal(sessionValid(value, 'pw', 'gen-2', now + 1000), false, 'the password changed');
		assert.equal(sessionValid(value, 'other', 'gen-1', now + 1000), false);
		const [version, expiry, signature] = value.split('.');
		assert.equal(sessionValid(`${version}.${Number(expiry) + 1}.${signature}`, 'pw', 'gen-1', now + 1000), false, 'the expiry cannot be extended');
		assert.equal(sessionValid(undefined, 'pw', 'gen-1'), false);
		assert.equal(sessionValid('garbage', 'pw', 'gen-1'), false);
	});
});

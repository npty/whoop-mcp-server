import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

/**
 * The owner's sign-in for the home page, which shows their sleep.
 *
 * SECURITY: the page is public, the data is not. The owner proves they hold
 * MCP_AUTH_PASSWORD, and gets a signed cookie that expires. The cookie is stateless (nothing
 * to store or lose on redeploy) and tied to the sign-in generation (auth/provider.ts), so
 * changing the password signs the browser out, as it does every AI app. HttpOnly keeps
 * scripts away from it and SameSite=Strict keeps other sites from using it.
 */
export const HOME_COOKIE = 'whoop_home';
export const HOME_SESSION_SECONDS = 7 * 24 * 60 * 60;

const VERSION = 'v1';

/** Compares two secrets without leaking, through their length or timing, how much matched. */
export function passwordMatches(given: unknown, expected: string): boolean {
	if (typeof given !== 'string') return false;
	const a = createHash('sha256').update(given).digest();
	const b = createHash('sha256').update(expected).digest();
	return timingSafeEqual(a, b);
}

function sign(password: string, generation: string, payload: string): string {
	const key = createHmac('sha256', password).update(`whoop-mcp-home:${generation}`).digest();
	return createHmac('sha256', key).update(payload).digest('base64url');
}

/** The cookie's value: a version, when it expires, and a signature over both. */
export function issueSession(password: string, generation: string, now = Date.now()): string {
	const payload = `${VERSION}.${now + HOME_SESSION_SECONDS * 1000}`;
	return `${payload}.${sign(password, generation, payload)}`;
}

export function sessionValid(value: string | undefined, password: string, generation: string, now = Date.now()): boolean {
	if (!value) return false;
	const parts = value.split('.');
	if (parts.length !== 3 || parts[0] !== VERSION || !/^\d{1,16}$/.test(parts[1])) return false;
	const expected = Buffer.from(sign(password, generation, `${parts[0]}.${parts[1]}`));
	const actual = Buffer.from(parts[2]);
	if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return false;
	return Number(parts[1]) > now;
}

/** One cookie from a Cookie header; undefined when absent. */
export function readCookie(header: string | undefined, name: string): string | undefined {
	for (const part of (header ?? '').split(';')) {
		const [key, ...rest] = part.trim().split('=');
		if (key === name) return rest.join('=');
	}
	return undefined;
}

function cookie(value: string, maxAge: number, secure: boolean): string {
	return `${HOME_COOKIE}=${value}; Max-Age=${maxAge}; Path=/; HttpOnly; SameSite=Strict${secure ? '; Secure' : ''}`;
}

export const setSessionCookie = (value: string, secure: boolean): string => cookie(value, HOME_SESSION_SECONDS, secure);
export const clearSessionCookie = (secure: boolean): string => cookie('', 0, secure);

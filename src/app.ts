import express, { type NextFunction, type Request, type Response } from 'express';
import { rateLimit } from 'express-rate-limit';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { mcpAuthRouter, getOAuthProtectedResourceMetadataUrl } from '@modelcontextprotocol/sdk/server/auth/router.js';
import { requireBearerAuth } from '@modelcontextprotocol/sdk/server/auth/middleware/bearerAuth.js';
import { WhoopError } from '@yuridivonis/whoop-client';
import type { Config } from './config.js';
import type { WhoopDatabase } from './database.js';
import { McpAuthProvider, signInGeneration } from './auth/provider.js';
import { createMcpServer, type ToolDeps } from './tools.js';
import { sendFirstRunPage } from './first-run-page.js';
import { renderHome, sendHome } from './home-page.js';
import { HOME_COOKIE, clearSessionCookie, issueSession, passwordMatches, readCookie, sessionValid, setSessionCookie } from './home-session.js';
import { loadSleep, renderSleep } from './sleep-page.js';
import { whoopMessage } from './whoop-messages.js';

export interface AppDeps extends Omit<ToolDeps, 'redirectUri' | 'mode' | 'whoopConfigured' | 'publicUrl'> {
	config: Config;
	/** Sign-ins for /mcp and the WHOOP tokens. */
	db: WhoopDatabase;
	/** Where sign-in events go; the server log by default. */
	log?: (line: string) => void;
}

function logToStdout(line: string): void {
	process.stdout.write(`${line}\n`);
}

function jsonRpcError(res: Response, status: number, message: string): void {
	res.status(status).json({ jsonrpc: '2.0', error: { code: -32000, message }, id: null });
}

/**
 * The MCP spec requires clients to accept both JSON and SSE responses, and the SDK answers
 * 406 when `text/event-stream` is missing. Some clients omit it, so it is added here. The
 * SDK reads the raw header list, which is why rawHeaders is patched as well.
 */
function acceptEventStream(req: Request, _res: Response, next: NextFunction): void {
	const accept = req.headers.accept ?? '';
	if (!accept.includes('text/event-stream') || !accept.includes('application/json')) {
		const value = 'application/json, text/event-stream';
		req.headers.accept = value;
		const index = req.rawHeaders.findIndex((header, i) => i % 2 === 0 && header.toLowerCase() === 'accept');
		if (index === -1) {
			req.rawHeaders.push('Accept', value);
		} else {
			req.rawHeaders[index + 1] = value;
		}
	}
	next();
}

export function createApp({ config, db, client, authStates, updates, log = logToStdout }: AppDeps): express.Express {
	const app = express();
	// The rate limits below need the client's address; see TRUST_PROXY in config.ts.
	app.set('trust proxy', config.trustProxy);
	app.use(express.json());

	const { generation, passwordChanged } = signInGeneration(db, config.authPassword);
	if (passwordChanged) {
		log('MCP_AUTH_PASSWORD changed: every client has been signed out and must sign in again.');
	}

	const mcpUrl = new URL('/mcp', config.publicUrl);
	const provider = new McpAuthProvider({
		db,
		password: config.authPassword,
		generation,
		resourceUrl: mcpUrl,
		allowedRedirectHosts: config.allowedRedirectHosts,
		log,
	});

	// SECURITY: forkers choose their own passwords, so failed sign-ins are limited per
	// address and in total. Successful sign-ins (a redirect) do not count. Mounted with
	// app.use, like the SDK's own /authorize handler, so every path that reaches the
	// password check (/authorize/, /AUTHORIZE, ...) is counted too.
	const failedSignIn = {
		skip: (req: Request) => req.method !== 'POST',
		skipSuccessfulRequests: true,
		standardHeaders: 'draft-8' as const,
		legacyHeaders: false,
	};
	app.use(
		'/authorize',
		rateLimit({ ...failedSignIn, windowMs: 15 * 60 * 1000, limit: 10, message: 'Too many failed sign-in attempts. Try again in 15 minutes.' }),
		rateLimit({ ...failedSignIn, windowMs: 60 * 60 * 1000, limit: 50, keyGenerator: () => 'all', message: 'Too many failed sign-in attempts. Try again in an hour.' }),
	);

	// OAuth 2.1 endpoints and discovery metadata: /authorize, /token, /register, /revoke,
	// /.well-known/oauth-authorization-server and /.well-known/oauth-protected-resource/mcp.
	app.use(mcpAuthRouter({ provider, issuerUrl: config.publicUrl, resourceServerUrl: mcpUrl, resourceName: 'Whoop MCP Server' }));

	const requireAuth = requireBearerAuth({
		verifier: provider,
		resourceMetadataUrl: getOAuthProtectedResourceMetadataUrl(mcpUrl),
	});

	app.get('/callback', async (req: Request, res: Response) => {
		const { code, state, error } = req.query;

		if (error !== undefined) {
			res.status(400).send('Whoop authorization was not completed. Ask your AI for a new link with get_auth_url.');
			return;
		}

		// SECURITY: only accept callbacks for links this server issued, once each.
		if (typeof state !== 'string' || !authStates.consume(state)) {
			res.status(400).send('This authorization link is invalid or has expired. Ask your AI for a new one with get_auth_url.');
			return;
		}

		if (typeof code !== 'string' || !code) {
			res.status(400).send('Missing authorization code');
			return;
		}

		try {
			// Saves the tokens and starts using them. No data is fetched until a tool asks.
			await client.connect(code);
			log('WHOOP authorization completed.');
			res.send('Authorization successful! You can close this window.');
		} catch (error) {
			// The operator's clue when, say, the WHOOP client secret is wrong.
			const message = error instanceof WhoopError ? whoopMessage(error) : error instanceof Error ? error.message : String(error);
			process.stderr.write(`Connecting WHOOP failed: ${message}\n`);
			res.status(500).send('Authorization failed. Please try again.');
		}
	});

	// SECURITY: the home page shows the owner's sleep, so it has its own sign-in, limited like
	// /authorize: failed attempts per address and in total, successful ones free.
	const secureCookie = config.publicUrl.protocol === 'https:';
	const failedHomeSignIn = { ...failedSignIn, skip: () => false };
	app.use(
		'/sign-in',
		rateLimit({ ...failedHomeSignIn, windowMs: 15 * 60 * 1000, limit: 10, message: 'Too many failed sign-in attempts. Try again in 15 minutes.' }),
		rateLimit({ ...failedHomeSignIn, windowMs: 60 * 60 * 1000, limit: 50, keyGenerator: () => 'all', message: 'Too many failed sign-in attempts. Try again in an hour.' }),
	);
	const hasSession = (req: Request): boolean => sessionValid(readCookie(req.headers.cookie, HOME_COOKIE), config.authPassword, generation);

	const homePage = async (res: Response, signedIn: boolean, signInError?: string): Promise<void> => {
		// SECURITY: before sign-in the page is built from the config alone: nothing from the request.
		if (!signedIn) {
			sendHome(res, renderHome({ config, signInError }), signInError ? 401 : 200);
			return;
		}
		try {
			sendHome(res, renderHome({ config, sleep: renderSleep(await loadSleep(client)) }));
		} catch (error) {
			const message = error instanceof WhoopError ? whoopMessage(error) : 'WHOOP did not answer. Reload in a moment.';
			if (!(error instanceof WhoopError)) log(`Home page: loading sleep failed: ${error instanceof Error ? error.message : String(error)}`);
			sendHome(res, renderHome({ config, sleepProblem: message }));
		}
	};

	// Public: connect instructions, and the owner's sleep after sign-in. Until the WHOOP app is
	// configured it's the set-up walkthrough instead, built from the config alone.
	app.get('/', (req: Request, res: Response, next: NextFunction) => {
		if (!config.whoopConfigured) {
			sendFirstRunPage(res, config);
			return;
		}
		homePage(res, hasSession(req)).catch(next);
	});

	app.post('/sign-in', express.urlencoded({ extended: false, limit: '2kb' }), (req: Request, res: Response, next: NextFunction) => {
		if (!config.whoopConfigured) {
			res.redirect(303, '/');
			return;
		}
		if (!passwordMatches((req.body as { password?: unknown } | undefined)?.password, config.authPassword)) {
			log('Home page sign-in failed: wrong password.');
			homePage(res, false, 'Wrong password. Try again.').catch(next);
			return;
		}
		log('Home page sign-in.');
		res.setHeader('Set-Cookie', setSessionCookie(issueSession(config.authPassword, generation), secureCookie));
		res.redirect(303, '/');
	});

	app.post('/sign-out', (_req: Request, res: Response) => {
		res.setHeader('Set-Cookie', clearSessionCookie(secureCookie));
		res.redirect(303, '/');
	});

	// Public, so it says nothing about the owner's data or Whoop connection.
	app.get('/health', (_req: Request, res: Response) => {
		res.json({ status: 'ok' });
	});

	// Every MCP request, with its outcome, so the operator can see who called and whether it worked.
	// No request or response body is logged: only the method, the path, the status and the duration.
	app.use('/mcp', (req: Request, res: Response, next: NextFunction) => {
		const started = Date.now();
		res.on('finish', () => log(`${req.method} /mcp ${res.statusCode} ${Date.now() - started}ms`));
		next();
	});

	// Stateless Streamable HTTP: every request gets its own server and transport, so there
	// are no sessions to leak, expire or lose on redeploy, and nothing is shared between clients.
	app.post('/mcp', requireAuth, acceptEventStream, async (req: Request, res: Response) => {
		const server = createMcpServer({
			client,
			authStates,
			updates,
			redirectUri: config.redirectUri,
			whoopConfigured: config.whoopConfigured,
			publicUrl: config.publicUrl,
			mode: 'http',
			log,
		});
		const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
		res.on('close', () => {
			transport.close().catch(() => {});
			server.close().catch(() => {});
		});

		try {
			await server.connect(transport);
			// express.json() has already consumed the body stream, so hand the parsed body over.
			await transport.handleRequest(req, res, req.body);
		} catch {
			if (!res.headersSent) {
				jsonRpcError(res, 500, 'Internal server error');
			}
		}
	});

	// A stateless server has no event stream to open (GET) and no session to end (DELETE).
	app.all('/mcp', requireAuth, (_req: Request, res: Response) => {
		res.set('Allow', 'POST');
		jsonRpcError(res, 405, 'Method not allowed');
	});

	app.get('/sse', (_req: Request, res: Response) => {
		res.status(410).send('SSE endpoint deprecated. Use /mcp with Streamable HTTP transport.');
	});

	return app;
}

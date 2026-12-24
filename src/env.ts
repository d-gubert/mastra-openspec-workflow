import { realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * The environment without the values that depend on the way the workflow started. `mastra dev` sets `NODE_ENV` and `PORT`.
 * The agents must use the Claude sign-in, so no `ANTHROPIC_*` or parent-session variable passes through.
 * Every other variable passes through, also a secret such as `GH_TOKEN`.
 */
export function cleanEnv(): Record<string, string | undefined> {
	const env: Record<string, string | undefined> = {};
	for (const [name, value] of Object.entries(process.env)) {
		if (/^(NODE_ENV$|PORT$|ANTHROPIC_|CLAUDE)/.test(name) && name !== 'CLAUDE_CONFIG_DIR') continue;
		env[name] = value;
	}
	return env;
}

/** The temporary folder of a session. It comes from the ID, so a resumed session gets the same one. The name is short, because a Unix socket path has a limit. */
export function sessionTmp(sessionId: string): string {
	return join(realpathSync(tmpdir()), `openspec-${sessionId.slice(0, 8)}`);
}

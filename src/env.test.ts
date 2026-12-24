import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, mock, test } from 'node:test';
import { ClaudeSDKAgent } from '@mastra/claude';
import { z } from 'zod';
import { agentEnv, ask, baseOptions } from './agents.js';
import { sessionTmp } from './env.js';
import { git, runCommand } from './repo.js';
import { optionsFor } from './roles.js';

const root = realpathSync(mkdtempSync(join(tmpdir(), 'openspec-env-')));
after(() => rmSync(root, { recursive: true }));

test('commands, git and agents do not get the variables of the start', async () => {
	const names = ['NODE_ENV', 'PORT', 'ANTHROPIC_API_KEY', 'CLAUDE_CODE_ENTRYPOINT', 'CLAUDE_CONFIG_DIR'];
	const before = names.map((name) => [name, process.env[name]] as const);
	Object.assign(process.env, { NODE_ENV: 'production', PORT: '4111', ANTHROPIC_API_KEY: 'key', CLAUDE_CODE_ENTRYPOINT: 'cli', CLAUDE_CONFIG_DIR: root });
	try {
		const print = `echo "${names.map((name) => `\${${name}-unset}`).join(' ')}"`;
		const expected = `unset unset unset unset ${root}`;
		assert.equal((await runCommand(print, root, 1)).output.trim(), expected);
		// An alias of git runs in the environment that a hook also gets.
		assert.equal(await git(root, ['-c', `alias.print=!${print}`, 'print']), expected);
		const env = agentEnv();
		assert.deepEqual(names.map((name) => env[name]), [undefined, undefined, undefined, undefined, root]);
		assert.equal((await runCommand('NODE_ENV=test bash -c \'echo "$NODE_ENV"\'', root, 1)).output.trim(), 'test');
	} finally {
		for (const [name, value] of before) value === undefined ? delete process.env[name] : (process.env[name] = value);
	}
});

test('commands and the shell of the agents are /bin/bash', async () => {
	const result = await runCommand('[[ $BASH == /bin/bash ]] && echo "$BASH"', root, 1);
	assert.deepEqual([result.exitCode, result.output.trim()], [0, '/bin/bash']);
	assert.equal(agentEnv().CLAUDE_CODE_SHELL, '/bin/bash');
});

test('no agent can leave a command in the background', () => {
	assert.equal(baseOptions('arbiter').env?.CLAUDE_CODE_DISABLE_BACKGROUND_TASKS, '1');
	for (const role of ['implementer', 'reviewer'] as const) {
		assert.equal(optionsFor(role, { ...context, sessionId: randomUUID() }).env?.CLAUDE_CODE_DISABLE_BACKGROUND_TASKS, '1');
	}
});

const context = { change: 'c', store: 's', codePath: root, changeDir: root };

test('the implementer and the reviewer each get a temporary folder that their options name', () => {
	const folders = (['implementer', 'reviewer'] as const).map((role) => {
		const sessionId = randomUUID();
		const options = optionsFor(role, { ...context, sessionId });
		const folder = sessionTmp(sessionId);
		assert.equal(folder, join(realpathSync(tmpdir()), `openspec-${sessionId.slice(0, 8)}`));
		assert.equal(options.env?.TMPDIR, folder);
		assert.ok(options.additionalDirectories?.includes(folder));
		assert.ok(JSON.stringify(options.systemPrompt).includes(folder));
		assert.ok(JSON.stringify(options.systemPrompt).includes('version 3.2'));
		assert.equal(options.allowedTools?.includes(`Edit(/${folder}/**)`), role === 'implementer');
		return folder;
	});
	assert.notEqual(folders[0], folders[1]);
	assert.equal(optionsFor('arbiter', { ...context, sessionId: randomUUID() }).env, undefined);
});

test('each message makes the temporary folder, also after a removal', async () => {
	const sessionId = randomUUID();
	const folder = sessionTmp(sessionId);
	const seen: boolean[] = [];
	// No model runs. The session does not exist, so `ask` starts it each time.
	const generate = mock.method(ClaudeSDKAgent.prototype, 'generate', async () => (seen.push(existsSync(folder)), { object: {} }) as never);
	try {
		const send = () => ask({ role: 'implementer', sessionId, message: 'm', schema: z.object({}), options: optionsFor('implementer', { ...context, sessionId }) });
		await send();
		rmSync(folder, { recursive: true });
		await send();
		assert.deepEqual(seen, [true, true]);
	} finally {
		generate.mock.restore();
		rmSync(folder, { recursive: true, force: true });
	}
});

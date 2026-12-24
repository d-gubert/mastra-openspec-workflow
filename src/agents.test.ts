import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, afterEach, mock, test } from 'node:test';
import { ClaudeSDKAgent } from '@mastra/claude';
import { z } from 'zod';
import { agentEnv, ask, baseOptions, type Role } from './agents.js';
import { sessionTmp } from './env.js';
import { implement, optionsFor, review, type ReviewInput } from './roles.js';
import type { Review, WorkOrder, WorkResult } from './schemas.js';

// No model runs: each test replaces the two methods of the SDK agent.
const root = realpathSync(mkdtempSync(join(tmpdir(), 'openspec-agents-')));
const configBefore = process.env.CLAUDE_CONFIG_DIR;
process.env.CLAUDE_CONFIG_DIR = join(root, 'config');
const sessions: string[] = [];
const newSession = () => (sessions.push(randomUUID()), sessions.at(-1)!);
afterEach(() => mock.restoreAll());
after(() => {
	configBefore === undefined ? delete process.env.CLAUDE_CONFIG_DIR : (process.env.CLAUDE_CONFIG_DIR = configBefore);
	for (const id of sessions) rmSync(sessionTmp(id), { recursive: true, force: true });
	rmSync(root, { recursive: true });
});

/** The SDK agent gives these answers in turn. The result lists the messages that it got. */
function answers(...list: unknown[]) {
	const messages: string[] = [];
	mock.method(ClaudeSDKAgent.prototype, 'generate', async (message: string) => (messages.push(message), { object: list.shift() }) as never);
	return messages;
}
const turn = () => ({ change: 'c', store: 's', codePath: root, changeDir: root, sessionId: newSession() });
const askNumber = (sessionId = newSession()) => ask({ role: 'arbiter', sessionId, message: 'first', schema: z.object({ n: z.number() }), options: { cwd: root }, check: ({ n }) => (n > 0 ? [] : [`${n} is too small`]) });

test('a test cannot start a real agent', async () => {
	await assert.rejects(askNumber(), /a test tried to start a real agent/);
});

test('an answer that breaks a rule goes back, and a correct one ends the turn', async () => {
	const messages = answers({ n: 0 }, { n: 1 });
	assert.deepEqual(await askNumber(), { n: 1 });
	assert.equal(messages.length, 2);
	assert.equal(messages[0], 'first');
	assert.match(messages[1]!, /breaks these rules:\n- 0 is too small/);
});

test('three wrong answers and an answer without the schema stop the turn', async () => {
	const messages = answers({ n: 0 }, { n: -1 }, { n: -2 }, { n: 1 });
	await assert.rejects(askNumber(), /breaks the rules 3 times:\n- -2 is too small/);
	assert.equal(messages.length, 3);
	answers({ n: 'text' });
	await assert.rejects(askNumber(), /The arbiter failed/);
});

test('a new session starts with its ID, and an existing one is resumed', async () => {
	const started: unknown[] = [];
	const resumed: unknown[] = [];
	mock.method(ClaudeSDKAgent.prototype, 'generate', async (_message: string, run: { sdkOptions: unknown }) => (started.push(run.sdkOptions), { object: { n: 1 } }) as never);
	mock.method(ClaudeSDKAgent.prototype, 'resumeGenerate', async (input: unknown) => (resumed.push(input), { object: { n: 1 } }) as never);
	const sessionId = newSession();
	await askNumber(sessionId);
	assert.deepEqual([started, resumed], [[{ sessionId }], []]);

	// Claude Code keeps a session in a folder with the name of the working folder.
	const folder = join(process.env.CLAUDE_CONFIG_DIR!, 'projects', root.replace(/[^a-zA-Z0-9]/g, '-'));
	mkdirSync(folder, { recursive: true });
	writeFileSync(join(folder, `${sessionId}.jsonl`), `${JSON.stringify({ type: 'user', uuid: randomUUID(), parentUuid: null, sessionId, cwd: root, timestamp: new Date().toISOString(), message: { role: 'user', content: 'first' } })}\n`);
	await askNumber(sessionId);
	assert.equal(started.length, 1);
	assert.deepEqual(resumed, [{ sessionId, message: 'first' }]);
});

test('the implementer can report only tasks of its order, and a pause needs a question', async () => {
	const order: WorkOrder = { change: 'c', store: 's', codePath: root, baseCommit: 'x', round: 1, fixes: [], gaps: [], tasks: ['1.1'] };
	const done: WorkResult = { status: 'done', tasksDone: ['1.1'], files: [], checks: [], deviations: [], question: null };
	const messages = answers({ ...done, tasksDone: ['1.1', '1.2'] }, { ...done, status: 'paused', question: ' ' }, done);
	assert.deepEqual(await implement(turn(), order, null), done);
	assert.match(messages[1]!, /task 1\.2 is not in the work order/);
	assert.match(messages[2]!, /a paused result needs a question/);
});

test('the reviewer gets one more try for a check that it could not do', async () => {
	const input: ReviewInput = { section: 1, tasks: ['1.1'], round: 1, files: [], testResults: [], differences: [], answers: [], accepted: [], fixes: [], previous: [], nextFinding: 1, reopened: [], movedHere: [], skipped: [], gaps: [] };
	const clean: Review = { findings: [], notVerified: [], checks: [], differences: [] };
	const open: Review = { ...clean, notVerified: [{ check: 'image build', reason: 'no Docker' }] };
	const messages = answers(open, open, clean);
	assert.deepEqual(await review(turn(), input, null), open);
	assert.equal(messages.length, 2);
	assert.match(messages[1]!, /image build[\s\S]*Try each one once more/);
});

test('each role gets only its tools and folders', () => {
	const codePath = '/work/code';
	const changeDir = '/work/store/change';
	const sessionId = newSession();
	const options = (role: Role) => optionsFor(role, { change: 'c', store: 's', codePath, changeDir, sessionId });
	const arbiter = options('arbiter');
	assert.deepEqual([arbiter.cwd, arbiter.tools, arbiter.allowedTools, arbiter.skills], [changeDir, ['Read', 'Grep', 'Glob'], [`Read(/${changeDir}/**)`], []]);

	const implementer = options('implementer');
	assert.deepEqual(implementer.allowedTools!.filter((tool) => /Edit|Write/.test(tool)), [`Edit(/${codePath}/**)`, `Edit(/${sessionTmp(sessionId)}/**)`]);
	const reviewer = options('reviewer');
	assert.ok(![...(reviewer.tools as string[]), ...reviewer.allowedTools!].some((tool) => /Edit|Write/.test(tool)));
	for (const { cwd, disallowedTools } of [implementer, reviewer]) {
		assert.equal(cwd, codePath);
		for (const command of ['git push', 'git commit', 'git reset', 'gh', 'npm publish']) assert.ok(disallowedTools!.includes(`Bash(${command}:*)`), command);
	}
	for (const role of ['arbiter', 'implementer', 'reviewer'] as const) {
		const { permissionMode, settings, strictMcpConfig } = baseOptions(role);
		assert.deepEqual([permissionMode, settings, strictMcpConfig], ['dontAsk', { disableAllHooks: true, autoMemoryEnabled: false, outputStyle: 'default' }, true]);
	}
});

test('git push fails in the environment of the agents, and works without it', () => {
	const remote = join(root, 'remote.git');
	const code = join(root, 'code');
	const git = (env: NodeJS.ProcessEnv, ...args: string[]) => execFileSync('git', args, { env, encoding: 'utf8', stdio: 'pipe' });
	git(process.env, 'init', '-q', '--bare', remote);
	git(process.env, 'init', '-qb', 'main', code);
	git(process.env, '-C', code, '-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-q', '--allow-empty', '-m', 'x');
	git(process.env, '-C', code, 'remote', 'add', 'origin', remote);
	assert.throws(() => git(agentEnv() as NodeJS.ProcessEnv, '-C', code, 'push', 'origin', 'main'), /push-is-disabled/);
	assert.equal(git(process.env, '-C', remote, 'branch', '--list').trim(), '');
	git(process.env, '-C', code, 'push', '-q', 'origin', 'main');
	assert.match(git(process.env, '-C', remote, 'branch', '--list'), /main/);
});

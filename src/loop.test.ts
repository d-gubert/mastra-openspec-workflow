import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { agents, answerRun, calls, finding, fixOne, setup, startRun } from './testing/scripted.js';
import { optionsFor } from './roles.js';

test('all batches run in order, each with new agents and one commit in both places', async () => {
	const { sample, settings, sessions, subjects } = setup({});
	const other = join(sample.storeRoot, 'openspec', 'other-work.md');
	writeFileSync(other, 'uncommitted work of the user');
	const result = await startRun(settings);
	assert.equal(result.status, 'done', JSON.stringify(result));
	assert.deepEqual(calls, ['pick', 'implement 1.1 r1', 'review 1 r1', 'decide commit', 'pick', 'implement 2.1 r1', 'review 2 r1', 'decide commit', 'review final r0', 'decide commit']);
	assert.equal(sessions.size, 8);
	assert.deepEqual(subjects(sample.codePath), ['feat: section 1', 'feat: section 2']);
	assert.deepEqual(subjects(sample.storeRoot), ['Add change greet', 'Approve 1', 'Approve 2', 'Approve final']);
	assert.equal(sample.git(sample.storeRoot, 'status', '--porcelain').trim(), '?? openspec/other-work.md');
	assert.equal(sample.git(sample.codePath, 'status', '--porcelain'), '');
	assert.match(readFileSync(join(sample.changeDir, 'runs', 'report.md'), 'utf8'), /Status: complete/);
	calls.length = 0;
	assert.equal((await startRun(settings)).status, 'done');
	assert.deepEqual(calls, []);
});

test('a failed test goes back without a review and uses a round; the third one stops', async () => {
	const once = setup({ code: ({ round }, { codePath }) => (round === 1 ? writeFileSync(join(codePath, 'broken'), '') : rmSync(join(codePath, 'broken'), { force: true })) });
	assert.equal((await startRun({ ...once.settings, checkpoints: [1] })).status, 'waiting');
	assert.deepEqual(calls, ['pick', 'implement 1.1 r1', 'implement 1.1 r2 [test-run]', 'review 1 r2', 'decide commit']);

	calls.length = 0;
	const always = setup({ code: ({ round }, { codePath }) => (round < 4 ? writeFileSync(join(codePath, 'broken'), '') : rmSync(join(codePath, 'broken'))) });
	const stopped = await startRun({ ...always.settings, checkpoints: [1] });
	assert.equal(stopped.status, 'waiting');
	assert.match(JSON.stringify(stopped), /still fail after round 3.*BROKEN FILE/);
	assert.deepEqual(calls, ['pick', 'implement 1.1 r1', 'implement 1.1 r2 [test-run]', 'implement 1.1 r3 [test-run]']);
	const resumed = await answerRun(stopped.runId, 'remove the file');
	assert.match(JSON.stringify(resumed), /Checkpoint: section 1/);
});

test('a finding is fixed in round 2 by the same agents', async () => {
	const { settings, sessions } = setup({ review: ({ section, round }) => (section === 1 && round === 1 ? { findings: [finding('1-1', 'WARNING')] } : {}), decide: ({ review }) => (review.findings[0] ? fixOne('1-1') : undefined) });
	await startRun({ ...settings, checkpoints: [1] });
	assert.deepEqual(calls, ['pick', 'implement 1.1 r1', 'review 1 r1', 'decide fix', 'implement 1.1 r2 [1-1]', 'review 1 r2', 'decide commit']);
	assert.equal(sessions.size, 3);
});

test('the same finding twice stops the run, and an answer opens new rounds', async () => {
	const { settings, sample, subjects } = setup({ review: ({ section, round }) => (section === 1 && round < 3 ? { findings: [finding('1-1', 'WARNING')] } : {}), decide: ({ review }) => (review.findings[0] ? fixOne('1-1') : undefined) });
	const stopped = await startRun({ ...settings, checkpoints: [1] });
	assert.match(JSON.stringify(stopped), /came back after a fix: 1-1/);
	assert.deepEqual(subjects(sample.codePath), []);
	await assert.rejects(startRunFails(settings), /uncommitted work/);
	assert.match(JSON.stringify(await answerRun(stopped.runId, 'try again')), /Checkpoint/);
	assert.deepEqual(calls.slice(-5), ['decide fix', 'decide fix', 'implement 1.1 r3 [1-1]', 'review 1 r3', 'decide commit']);
	assert.deepEqual(subjects(sample.codePath), ['feat: section 1']);
});
async function startRunFails(settings: Parameters<typeof startRun>[0]) {
	const result = await startRun(settings);
	if (result.status === 'failed') throw new Error(result.error);
}

test('three rounds with new findings stop the run', async () => {
	const { settings } = setup({ review: ({ round }) => ({ findings: [finding(`1-${round}`, 'WARNING')] }), decide: ({ review }) => fixOne(review.findings[0]!.id) });
	assert.match(JSON.stringify(await startRun(settings)), /Round 3 still has a finding to fix: 1-3/);
	assert.equal(calls.filter((call) => call.startsWith('implement')).length, 3);
});

test('a question of the implementer waits, and the answer reaches the implementer', async () => {
	const answers: (string | null)[] = [];
	const { settings } = setup({ code: (_order, _sample, answer) => (answers.push(answer), answer ? {} : { status: 'paused', tasksDone: [], question: 'Which port?' }) });
	const stopped = await startRun({ ...settings, checkpoints: [1] });
	assert.match(JSON.stringify(stopped), /Which port\?/);
	assert.match(JSON.stringify(await answerRun(stopped.runId, '3041')), /Checkpoint/);
	assert.deepEqual(answers, [null, '3041']);
});

test('a session keeps its temporary folder over an answer, and the commit removes the folders', async () => {
	const { settings } = setup({ code: (_order, _sample, answer) => (answer ? {} : { status: 'paused', tasksDone: [], question: 'Which port?' }) });
	const { implement, review } = agents;
	const folders: Record<'implementer' | 'reviewer', string[]> = { implementer: [], reviewer: [] };
	// The scripted agents call no `ask`, so the test makes the folder.
	const use = (role: keyof typeof folders, turn: Parameters<typeof implement>[0]) => {
		const folder = optionsFor(role, turn).env!.TMPDIR!;
		mkdirSync(folder, { recursive: true });
		folders[role].push(folder);
	};
	agents.implement = (turn, order, answer) => (use('implementer', turn), implement(turn, order, answer));
	agents.review = (turn, input, answer) => (use('reviewer', turn), review(turn, input, answer));

	const stopped = await startRun({ ...settings, checkpoints: [1] });
	assert.ok(existsSync(folders.implementer[0]!), 'the folder stays while the run waits');
	assert.match(JSON.stringify(await answerRun(stopped.runId, '3041')), /Checkpoint/);
	assert.equal(folders.implementer.length, 2);
	assert.equal(folders.implementer[0], folders.implementer[1]);
	assert.notEqual(folders.implementer[0], folders.reviewer[0]);
	for (const folder of [...folders.implementer, ...folders.reviewer]) assert.equal(existsSync(folder), false, folder);
});

test('the openspec calls of the workflow do not get the variables of the start', async () => {
	const { settings, sample } = setup({});
	const real = execFileSync('/bin/sh', ['-c', 'command -v openspec'], { encoding: 'utf8' }).trim();
	const seen = join(sample.root, 'openspec-calls.txt');
	// A stub on the PATH records what it gets, and then starts the real command.
	mkdirSync(join(sample.root, 'stub'));
	writeFileSync(join(sample.root, 'stub', 'openspec'), `#!/bin/sh\necho "$1 \${NODE_ENV-unset} \${PORT-unset} \${ANTHROPIC_API_KEY-unset}" >> '${seen}'\nexec '${real}' "$@"\n`, { mode: 0o755 });
	const names = ['PATH', 'NODE_ENV', 'PORT', 'ANTHROPIC_API_KEY'];
	const before = names.map((name) => [name, process.env[name]] as const);
	Object.assign(process.env, { PATH: `${join(sample.root, 'stub')}:${process.env.PATH}`, NODE_ENV: 'production', PORT: '4111', ANTHROPIC_API_KEY: 'key' });
	try {
		assert.equal((await startRun(settings)).status, 'done');
	} finally {
		for (const [name, value] of before) value === undefined ? delete process.env[name] : (process.env[name] = value);
	}
	const lines = readFileSync(seen, 'utf8').trim().split('\n');
	assert.deepEqual([...new Set(lines)].sort(), ['status unset unset unset', 'validate unset unset unset']);
});

test('gaps, new tasks, project tasks and skipped warnings reach the documents and the report', async () => {
	const { settings, sample } = setup({
		review: ({ section }) => (section === 1 ? { findings: [finding('1-1', 'WARNING', 'Long names'), finding('1-2', 'WARNING', 'Later test'), finding('1-3', 'WARNING', 'Translations')] } : {}),
		decide: ({ section }) =>
			section === 1
				? {
						decisions: [{ finding: '1-1', route: 'gap', reason: 'spec holds' }, { finding: '1-2', route: 'task', reason: 'needs 2.1' }, { finding: '1-3', route: 'project', reason: 'out of scope' }],
						gaps: [{ finding: '1-1', title: 'Long names', gap: 'no limit', reason: 'spec holds', lookAgain: 'later' }],
						newTasks: [{ finding: '1-2', place: 'change', number: '2.3', action: 'Compare both', check: 'with a test', needs: ['2.1'] }, { finding: '1-3', place: 'project', number: null, action: 'Translate', check: 'with a German name', needs: [] }],
					}
				: undefined,
	});
	assert.equal((await startRun(settings)).status, 'done');
	const read = (name: string) => readFileSync(join(sample.changeDir, name), 'utf8');
	assert.match(read('tasks.md'), /- \[x\] 2\.3 Compare both; verify with a test \(needs 2\.1, from 1-2\)/);
	assert.match(read('gaps.md'), /## 1-1: Long names \(WARNING\)/);
	const report = read('runs/report.md');
	for (const row of ['| 1-1 | 1 | Long names | gap | spec holds |', '| 1-2 | 1 | Later test | task | needs 2.1 |', '| 1-3 | 1 | Translations | project | out of scope |', '- [ ] P1 Translate']) assert.ok(report.includes(row), row);
});

test('each code commit passes its tests without a later commit', async () => {
	const { sample, settings } = setup({
		code: ({ tasks }, { codePath }) => {
			const section = Number(tasks[0]![0]);
			writeFileSync(join(codePath, `part-${section}.mjs`), '');
			writeFileSync(join(codePath, 'verify.mjs'), Array.from({ length: section }, (_, index) => `import './part-${index + 1}.mjs';\n`).join(''));
		},
	});
	assert.equal((await startRun({ ...settings, testCommands: ['node verify.mjs'] })).status, 'done');
	const commits = sample.git(sample.codePath, 'rev-list', '--reverse', 'HEAD').trim().split('\n').slice(1);
	assert.equal(commits.length, 2);
	for (const commit of commits) {
		sample.git(sample.codePath, 'checkout', '-q', commit);
		execFileSync(process.execPath, ['verify.mjs'], { cwd: sample.codePath, stdio: 'pipe' });
	}
});

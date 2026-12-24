import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { agents, answerRun, calls, finding, fixOne, setup, startRun } from './testing/scripted.js';

test('a fix in the final review starts one more batch', async () => {
	const { settings, sample, subjects } = setup({ review: ({ section, round }) => (section === 'final' && round === 0 ? { findings: [finding('final-1', 'CRITICAL')] } : {}), decide: ({ review }) => (review.findings[0] ? fixOne('final-1') : undefined) });
	assert.equal((await startRun(settings)).status, 'done');
	assert.deepEqual(calls.slice(-5), ['review final r0', 'decide fix', 'implement 1.1 r1 [final-1]', 'review final r1', 'decide commit']);
	assert.deepEqual(subjects(sample.codePath), ['feat: section 1', 'feat: section 2', 'feat: section final']);
});

test('a second start continues after the last approved batch', async () => {
	let crash = true;
	const { settings, sample } = setup({
		code: ({ tasks, round }, { codePath }) => {
			if (tasks[0] === '2.1' && crash) throw new Error('the laptop went to sleep');
			writeFileSync(join(codePath, `${tasks[0]}-${round}.txt`), 'x');
		},
	});
	assert.match(JSON.stringify(await startRun(settings)), /laptop went to sleep/);
	crash = false;
	calls.length = 0;
	assert.equal((await startRun(settings)).status, 'done');
	assert.deepEqual(calls.slice(0, 3), ['pick', 'implement 2.1 r1', 'review 2 r1']);
	assert.ok(existsSync(join(sample.changeDir, 'runs', '003-section-2', 'approved.json')));
});

test('writes of an agent in the wrong place are caught', async () => {
	const ticks = setup({ code: (order, { changeDir, codePath }) => {
		const file = join(changeDir, 'tasks.md');
		writeFileSync(file, readFileSync(file, 'utf8').replace('[ ] 1.1', '[x] 1.1'));
		writeFileSync(join(codePath, 'a.txt'), 'x');
	} });
	assert.match(JSON.stringify(await startRun({ ...ticks.settings, checkpoints: [1] })), /Checkpoint/);

	const spec = setup({ code: (_order, { changeDir }) => writeFileSync(join(changeDir, 'design.md'), 'new design') });
	assert.match(JSON.stringify(await startRun(spec.settings)), /changed documents of the change: design\.md/);

	const reviewer = setup({ review: (_input, { codePath }) => (writeFileSync(join(codePath, 'reviewer.txt'), 'x'), {}) });
	assert.match(JSON.stringify(await startRun(reviewer.settings)), /worktree changed during the review/);
});

test('a check that nobody can verify stops the run without a verdict', async () => {
	const { settings } = setup({ review: () => ({ notVerified: [{ check: 'image build', reason: 'no Docker' }] }) });
	assert.match(JSON.stringify(await startRun(settings)), /image build: no Docker/);
	assert.ok(!calls.some((call) => call.startsWith('decide')));
});

test('a failed commit keeps the approved work, and the answer tries again', async () => {
	const { settings, sample, subjects } = setup({});
	const hook = join(sample.repoPath, '.git', 'hooks', 'pre-commit');
	writeFileSync(hook, '#!/bin/sh\necho no commit today\nexit 1\n', { mode: 0o755 });
	const stopped = await startRun({ ...settings, checkpoints: [1] });
	assert.match(JSON.stringify(stopped), /no commit today/);
	assert.match(readFileSync(join(sample.changeDir, 'tasks.md'), 'utf8'), /\[ \] 1\.1/);
	rmSync(hook);
	assert.match(JSON.stringify(await answerRun(stopped.runId, 'fixed')), /Checkpoint/);
	assert.deepEqual(subjects(sample.codePath), ['feat: section 1']);
});

test('the source repository stays as it is, and all agents get the same worktree', async () => {
	const { settings, sample } = setup({});
	writeFileSync(join(sample.repoPath, 'package.json'), 'my edit');
	writeFileSync(join(sample.repoPath, 'mine.txt'), 'untracked');
	const state = () => ['status --porcelain=v2 --branch', 'diff', 'log --oneline main'].map((args) => sample.git(sample.repoPath, ...args.split(' ')));
	const before = state();
	const folders = new Set<string>();
	const { implement, review, decide, pickBatch } = agents;
	agents.pickBatch = (turn, ...rest) => (folders.add(turn.codePath), pickBatch(turn, ...rest));
	agents.implement = (turn, order, ...rest) => (folders.add(turn.codePath).add(order.codePath), implement(turn, order, ...rest));
	agents.review = (turn, ...rest) => (folders.add(turn.codePath), review(turn, ...rest));
	agents.decide = (turn, ...rest) => (folders.add(turn.codePath), decide(turn, ...rest));
	const result = await startRun(settings);
	assert.equal(result.status, 'done', JSON.stringify(result));
	assert.deepEqual([...folders], [sample.codePath]);
	assert.deepEqual(state(), before);
	assert.equal(sample.git(sample.repoPath, 'log', '--format=%s', 'openspec/greet').trim(), 'feat: section 2\nfeat: section 1\nStart');

	// The work is merged and the worktree is removed. A new start has nothing to do, and creates nothing.
	sample.git(sample.repoPath, 'worktree', 'remove', sample.codePath);
	sample.git(sample.repoPath, 'branch', '-D', 'openspec/greet');
	assert.equal((await startRun(settings)).status, 'done');
	assert.equal(existsSync(sample.codePath), false);
});

test('an answer after a checkpoint finds the worktree again, also when its folder is gone', async () => {
	const { settings, sample, subjects } = setup({});
	const first = await startRun({ ...settings, checkpoints: [1, 2] });
	rmSync(sample.codePath, { recursive: true });
	const second = await answerRun(first.runId, 'go on');
	assert.match(JSON.stringify(second), /Checkpoint: section 2/);
	writeFileSync(join(sample.codePath, 'mine.txt'), 'x');
	assert.match(JSON.stringify(await answerRun(first.runId, 'go on')), /uncommitted work/);
	rmSync(join(sample.codePath, 'mine.txt'));
	assert.equal((await answerRun(first.runId, 'clean')).status, 'done');
	assert.deepEqual(subjects(sample.codePath), ['feat: section 1', 'feat: section 2']);
	assert.equal(sample.git(sample.repoPath, 'worktree', 'list').trim().split('\n').length, 2);
});

test('an answer inside a batch does not go on without the worktree of that batch', async () => {
	const { settings, sample } = setup({ code: (_order, { codePath }, answer) => (writeFileSync(join(codePath, 'half.txt'), 'x'), answer ? {} : { status: 'paused', tasksDone: [], question: 'Which port?' }) });
	const stopped = await startRun({ ...settings, checkpoints: [1] });
	sample.git(sample.repoPath, 'worktree', 'move', sample.codePath, join(sample.root, 'moved'));
	const gone = await answerRun(stopped.runId, '3041');
	assert.match(JSON.stringify(gone), /worktree of this batch is gone.*Which port\?/);
	sample.git(sample.repoPath, 'worktree', 'move', join(sample.root, 'moved'), sample.codePath);
	assert.match(JSON.stringify(await answerRun(stopped.runId, '3041')), /Checkpoint/);
});

test('a second start fails while the first run works, and works after it waits', async () => {
	let second: unknown;
	const { settings } = setup({
		code: async (_order, { codePath }) => {
			second ??= await startRun({ ...settings, checkpoints: [1] });
			writeFileSync(join(codePath, 'a.txt'), 'x');
		},
	});
	assert.match(JSON.stringify(await startRun({ ...settings, checkpoints: [1] })), /Checkpoint: section 1/);
	assert.match(JSON.stringify(second), /"status":"failed".*Another run works in the worktree/);
	assert.match(JSON.stringify(await startRun({ ...settings, checkpoints: [2] })), /Checkpoint: section 2/);
});

test('an invalid or unknown change fails the run and creates nothing', async () => {
	const { settings, sample } = setup({});
	const untouched = () => {
		assert.deepEqual(calls, []);
		assert.equal(existsSync(sample.codePath), false);
		assert.equal(sample.git(sample.repoPath, 'branch', '--format=%(refname:short)').trim(), 'main');
		assert.equal(existsSync(join(sample.changeDir, 'runs')), false);
	};
	const unknown = await startRun({ ...settings, change: 'nothing' });
	assert.equal(unknown.status, 'failed');
	assert.match(JSON.stringify(unknown), /openspec validate failed.*nothing/);
	untouched();

	breakSpec(sample.changeDir);
	const invalid = await startRun(settings);
	assert.equal(invalid.status, 'failed');
	assert.match(JSON.stringify(invalid), /openspec validate failed.*scenario/i);
	untouched();
});

const specFile = (changeDir: string) => join(changeDir, 'specs', 'greeting', 'spec.md');
/** A requirement without a scenario fails strict validation. */
const breakSpec = (changeDir: string) => writeFileSync(specFile(changeDir), `${readFileSync(specFile(changeDir), 'utf8')}\n### Requirement: Wave\n\nThe library SHALL wave.\n`);

test('an invalid edit during a wait keeps the run waiting until it is corrected', async () => {
	const { settings, sample } = setup({ code: (_order, { codePath }, answer) => (writeFileSync(join(codePath, 'a.txt'), 'x'), answer ? {} : { status: 'paused', tasksDone: [], question: 'Which port?' }) });
	const stopped = await startRun({ ...settings, checkpoints: [1] });
	const spec = readFileSync(specFile(sample.changeDir), 'utf8');
	breakSpec(sample.changeDir);
	calls.length = 0;
	// The second answer changes nothing, and the output of the validation is there only once.
	for (const answer of ['3041', '3041']) {
		const again = await answerRun(stopped.runId, answer);
		assert.ok(again.status === 'waiting', JSON.stringify(again));
		assert.match(again.question, /^openspec validate failed/);
		assert.equal(again.question.match(/openspec validate failed/g)!.length, 1);
		assert.match(again.question, /The implementer asks: Which port\?$/);
	}
	assert.deepEqual(calls, []);

	writeFileSync(specFile(sample.changeDir), spec.replace('Hello, Ada!', 'Hello, Ada.'));
	assert.match(JSON.stringify(await answerRun(stopped.runId, '3041')), /Checkpoint: section 1/);
	assert.deepEqual(calls, ['implement 1.1 r1', 'review 1 r1', 'decide commit']);

	// A checkpoint has no batch, and the validation applies there too.
	const approved = readFileSync(specFile(sample.changeDir), 'utf8');
	breakSpec(sample.changeDir);
	calls.length = 0;
	const checkpoint = await answerRun(stopped.runId, 'go on');
	assert.ok(checkpoint.status === 'waiting', JSON.stringify(checkpoint));
	assert.match(checkpoint.question, /^openspec validate failed[\s\S]*Checkpoint: section 1/);
	assert.deepEqual(calls, []);
	writeFileSync(specFile(sample.changeDir), approved);
	assert.match(JSON.stringify(await answerRun(stopped.runId, 'go on')), /Which port/);
	assert.deepEqual(calls, ['pick', 'implement 2.1 r1']);
});

test('a change folder that is gone during a wait keeps the run waiting', async () => {
	const { settings, sample } = setup({ code: (_order, { codePath }, answer) => (writeFileSync(join(codePath, 'a.txt'), 'x'), answer ? {} : { status: 'paused', tasksDone: [], question: 'Which port?' }) });
	const away = join(sample.root, 'away');
	const answerWithoutFolder = async (runId: string, question: RegExp) => {
		renameSync(sample.changeDir, away);
		calls.length = 0;
		// The second answer shows that the problem is there only once.
		for (const answer of ['go on', 'go on']) {
			const again = await answerRun(runId, answer);
			assert.ok(again.status === 'waiting', JSON.stringify(again));
			assert.match(again.question, /^The documents of the change cannot be read/);
			assert.equal(again.question.match(/cannot be read/g)!.length, 1);
			assert.match(again.question, question);
		}
		assert.deepEqual(calls, []);
		renameSync(away, sample.changeDir);
	};

	const inBatch = await startRun({ ...settings, checkpoints: [1] });
	await answerWithoutFolder(inBatch.runId, /The implementer asks: Which port\?$/);
	assert.match(JSON.stringify(await answerRun(inBatch.runId, '3041')), /Checkpoint: section 1/);
	assert.deepEqual(calls, ['implement 1.1 r1', 'review 1 r1', 'decide commit']);

	await answerWithoutFolder(inBatch.runId, /Checkpoint: section 1/);
	assert.match(JSON.stringify(await answerRun(inBatch.runId, 'go on')), /Which port/);
	assert.deepEqual(calls, ['pick', 'implement 2.1 r1']);
});

test('a change that is invalid only with the edits of the workflow gets no commit', async () => {
	const { settings, sample, subjects } = setup({
		review: () => ({ findings: [finding('1-1', 'WARNING')] }),
		decide: () => ({ decisions: [{ finding: '1-1', route: 'gap', reason: 'r' }], gaps: [{ finding: '1-1', title: 't', gap: 'g', reason: 'r', lookAgain: 'later' }] }),
	});
	const tasks = readFileSync(join(sample.changeDir, 'tasks.md'), 'utf8');
	// A wrapper on the PATH fails the validation as soon as the task of the batch is ticked.
	const real = execFileSync('/bin/sh', ['-c', 'command -v openspec'], { encoding: 'utf8' }).trim();
	mkdirSync(join(sample.root, 'stub'));
	writeFileSync(
		join(sample.root, 'stub', 'openspec'),
		`#!/bin/sh\nif [ "$1" = validate ] && grep -q '\\[x\\] 1\\.1' '${join(sample.changeDir, 'tasks.md')}'; then echo 'TICKED TASK IS INVALID'; exit 1; fi\nexec '${real}' "$@"\n`,
		{ mode: 0o755 },
	);
	const path = process.env.PATH;
	process.env.PATH = `${join(sample.root, 'stub')}:${path}`;
	try {
		const stopped = await startRun(settings);
		assert.ok(stopped.status === 'waiting', JSON.stringify(stopped));
		assert.match(stopped.question, /commit of section 1.*failed: openspec validate failed: TICKED TASK IS INVALID/);
	} finally {
		process.env.PATH = path;
	}
	assert.equal(readFileSync(join(sample.changeDir, 'tasks.md'), 'utf8'), tasks);
	for (const file of ['gaps.md', 'runs/report.md']) assert.equal(existsSync(join(sample.changeDir, file)), false, file);
	assert.deepEqual(subjects(sample.codePath), []);
	assert.deepEqual(subjects(sample.storeRoot), ['Add change greet']);
});

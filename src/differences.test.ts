import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { agents, answerRun, finding, fixOne, setup, startRun } from './testing/scripted.js';
import { checkReview, checkVerdict, reviewMessage, type ReviewInput } from './roles.js';
import type { BatchRecord, Finding, Review, Verdict } from './schemas.js';
import { parseTasks } from './tasks.js';

type State = Review['differences'][number];
const given = (id: string, state: State['state'], findingId: string | null = null): State => ({ id, state, reason: `${id} is ${state}`, finding: findingId });
const record = (changeDir: string, folder: string): BatchRecord => JSON.parse(readFileSync(join(changeDir, 'runs', folder, 'approved.json'), 'utf8'));
const states = (changeDir: string, folder: string) => record(changeDir, folder).differences.map(({ id, state, toTask }) => [id, state, toTask]);
const contradiction = (id: string): Finding => ({ ...finding(id, 'WARNING'), contradicts: ['task'] });

const open = (id: string, deferredBefore = false) => ({ id, text: `text of ${id}`, deferredBefore, reason: null });
const input: ReviewInput = { section: 1, tasks: ['1.1'], round: 1, files: [], testResults: [], differences: [open('1-d1')], answers: [], accepted: [], fixes: [], previous: [], nextFinding: 1, reopened: [], movedHere: [], skipped: [], gaps: [] };
const problems = (states: State[], findings: Finding[] = [], changed: Partial<ReviewInput> = {}) => checkReview({ findings, notVerified: [], checks: [], differences: states }, { ...input, ...changed });

test('7.2: each open difference needs exactly one state', () => {
	const two = { differences: [open('1-d1'), open('1-d2')] };
	assert.deepEqual(problems([given('1-d1', 'accepted')], [], two), ['the difference 1-d2 needs exactly one state in "differences"']);
	assert.match(problems([given('1-d1', 'accepted'), given('1-d1', 'accepted')]).join(), /1-d1 needs exactly one state/);
	assert.match(problems([given('1-d1', 'accepted'), given('1-d9', 'accepted')]).join(), /1-d9 is not an open difference/);
	assert.deepEqual(problems([given('1-d1', 'accepted')]), []);
});

test('7.2: an accepted difference names no finding', () => {
	assert.deepEqual(problems([given('1-d1', 'accepted', '1-1')], [contradiction('1-1')]), ['1-d1 is accepted, so its "finding" is null']);
	assert.deepEqual(problems([given('1-d1', 'accepted', null)]), []);
});

test('7.2: raised and deferred need a finding with the right "contradicts"', () => {
	const plain = [finding('1-1', 'WARNING')];
	const named = [contradiction('1-1')];
	for (const state of ['raised', 'deferred'] as const) {
		assert.match(problems([given('1-d1', state)], named).join(), /needs a finding of this review/);
		assert.match(problems([given('1-d1', state, '1-9')], named).join(), /needs a finding of this review/);
	}
	assert.match(problems([given('1-d1', 'raised', '1-1')], plain).join(), /"contradicts" of 1-1 must name/);
	assert.match(problems([given('1-d1', 'deferred', '1-1')], named).join(), /cannot be deferred, and 1-1 contradicts task/);
	assert.deepEqual(problems([given('1-d1', 'raised', '1-1')], named), []);
	assert.deepEqual(problems([given('1-d1', 'deferred', '1-1')], plain), []);
});

test('7.2 and 7.4: the final review cannot defer, and no review defers twice', () => {
	const last = [finding('final-1', 'WARNING')];
	assert.match(problems([given('1-d1', 'deferred', 'final-1')], last, { section: 'final', tasks: [], differences: [open('1-d1', true)] }).join(), /final review cannot defer/);
	assert.match(problems([given('1-d1', 'deferred', '2-1')], [finding('2-1', 'WARNING')], { section: 2, tasks: ['2.1'], differences: [open('1-d1', true)] }).join(), /1-d1 was deferred before/);
});

const sections = parseTasks('## 1. A\n\n- [ ] 1.1 a\n\n## 2. B\n\n- [ ] 2.1 b\n- [x] 2.2 c\n');
const verdict = (route: 'move' | 'gap', toTask: string | null): Verdict => ({
	verdict: 'commit', decisions: [{ finding: '1-1', route, reason: 'r', toTask }], fixes: [], newTasks: [], amendments: [], documentStop: null,
	gaps: route === 'gap' ? [{ finding: '1-1', title: 't', gap: 'g', reason: 'r', lookAgain: 'later' }] : [], codeCommit: 'feat: x', storeCommit: 'Approve', question: null,
});

test('7.3: a deferral needs an open task of a later section', () => {
	const review: Review = { findings: [finding('1-1', 'WARNING')], notVerified: [], checks: [], differences: [given('1-d1', 'deferred', '1-1')] };
	const check = (toTask: string) => checkVerdict(verdict('move', toTask), { section: 1, tasks: ['1.1'], round: 1, review, testResults: [], codeChanged: true, sections, documents: { design: '', task: '' }, answers: [] });
	assert.deepEqual(check('2.1'), []);
	for (const task of ['2.2', '9.9', '1.1']) assert.deepEqual(check(task), ['1-1: toTask must be an open task of a later section'], task);
});

/** Each section reports one difference. The reviewer of section 1 defers its one. */
function deferring(route: 'move' | 'gap' = 'move', review?: (input: ReviewInput) => Partial<Review>) {
	const made = setup({
		code: ({ tasks, round }, { codePath }) => {
			writeFileSync(join(codePath, `${tasks[0]}-${round}.txt`), 'x');
			return { deviations: [`difference of ${tasks[0]}`] };
		},
		review: (input) =>
			review?.(input) ??
			(input.section === 1
				? { findings: [finding('1-1', 'WARNING')], differences: [given('1-d1', 'deferred', '1-1')] }
				: { differences: input.differences.map(({ id }) => given(id, 'accepted')) }),
		decide: ({ section, review }) => (section === 1 && review.findings[0] ? verdict(route, route === 'move' ? '2.1' : null) : undefined),
	});
	const inputs: ReviewInput[] = [];
	const scripted = agents.review;
	agents.review = (turn, input, answer) => (inputs.push(input), scripted(turn, input, answer));
	return { ...made, inputs };
}

test('7.1 and 7.4: the batch of the linked task decides on a deferred difference', async () => {
	const { settings, sample, inputs } = deferring();
	assert.equal((await startRun(settings)).status, 'done');
	assert.deepEqual(states(sample.changeDir, '001-section-1'), [['1-d1', 'deferred', '2.1']]);
	assert.deepEqual(inputs[1]!.differences.map(({ id, text, deferredBefore }) => [id, text, deferredBefore]), [
		['1-d1', 'difference of 1.1', true],
		['2-d1', 'difference of 2.1', false],
	]);
	assert.match(reviewMessage(sample, inputs[1]!), /1-d1: difference of 1\.1 \(An earlier review deferred it: 1-d1 is deferred/);
	assert.deepEqual(states(sample.changeDir, '002-section-2'), [['1-d1', 'accepted', null], ['2-d1', 'accepted', null]]);
	assert.deepEqual(inputs.at(-1)!.differences, []);
	const report = readFileSync(join(sample.changeDir, 'runs', 'report.md'), 'utf8');
	assert.match(report, /\| 1-d1 \| 2 \| difference of 1\.1 \| 1-d1 is accepted \|/);
});

test('7.3: with another route, the deferred difference is raised and does not come back', async () => {
	const { settings, sample, inputs } = deferring('gap');
	assert.equal((await startRun(settings)).status, 'done');
	assert.deepEqual(states(sample.changeDir, '001-section-1'), [['1-d1', 'raised', null]]);
	assert.deepEqual(inputs[1]!.differences.map(({ id }) => id), ['2-d1']);
});

test('7.4: the final review gets a difference whose linked task is gone', async () => {
	const { settings, sample, inputs } = deferring();
	const stopped = await startRun({ ...settings, checkpoints: [1] });
	const tasksFile = join(sample.changeDir, 'tasks.md');
	writeFileSync(tasksFile, readFileSync(tasksFile, 'utf8').replace(/- \[ \] 2\.1 .*\n/, ''));
	sample.git(sample.storeRoot, 'commit', '-qm', 'Remove task 2.1', '--', tasksFile);
	assert.equal((await answerRun(stopped.runId, 'go on')).status, 'done');
	assert.deepEqual(inputs.map(({ section, differences }) => [section, differences.map(({ id }) => id)]), [
		[1, ['1-d1']],
		[2, ['2-d1']],
		['final', ['1-d1']],
	]);
	assert.deepEqual(states(sample.changeDir, '003-final'), [['1-d1', 'accepted', null]]);
});

test('7.1: the numbers continue after the approved batches, and a fix round adds only new texts', async () => {
	let turns = 0;
	const asked: [number, string[]][] = [];
	const { settings, sample } = setup({
		code: (_order, { codePath }) => {
			writeFileSync(join(codePath, `${++turns}.txt`), 'x');
			return { deviations: turns === 1 ? ['one'] : ['one', 'two'] };
		},
		review: ({ section, round, differences }) => {
			if (section === 1) asked.push([round, differences.map(({ id }) => id)]);
			return {
				findings: section === 'final' && round === 0 ? [finding('final-1', 'CRITICAL')] : section === 1 && round === 1 ? [finding('1-1', 'WARNING')] : [],
				differences: differences.map(({ id }) => ({ ...given(id, 'accepted'), reason: `round ${round}` })),
			};
		},
		decide: ({ review }) => (review.findings[0] ? fixOne(review.findings[0].id) : undefined),
	});
	assert.equal((await startRun(settings)).status, 'done');
	assert.deepEqual(asked, [[1, ['1-d1']], [2, ['1-d2']]]);
	assert.deepEqual(record(sample.changeDir, '001-section-1').differences.map(({ id, state, reason }) => [id, state, reason]), [['1-d1', 'accepted', 'round 1'], ['1-d2', 'accepted', 'round 2']]);
	assert.deepEqual(record(sample.changeDir, '001-section-1').differences.map(({ id, text }) => [id, text]), [['1-d1', 'one'], ['1-d2', 'two']]);
	assert.deepEqual(record(sample.changeDir, '002-section-2').differences.map(({ id }) => id), ['2-d1', '2-d2']);
	assert.deepEqual(record(sample.changeDir, '003-final').differences.map(({ id }) => id), ['final-d1', 'final-d2']);
});

test('7.1: a second batch of a section continues its numbers', async () => {
	const { settings, sample } = setup({
		code: (_order, { codePath }) => (writeFileSync(join(codePath, `${Math.random()}.txt`), 'x'), { deviations: ['one'] }),
		review: ({ differences }) => ({ differences: differences.map(({ id }) => given(id, 'accepted')) }),
	});
	const stopped = await startRun({ ...settings, checkpoints: [1] });
	const tasksFile = join(sample.changeDir, 'tasks.md');
	writeFileSync(tasksFile, readFileSync(tasksFile, 'utf8').replace(/(- \[x\] 1\.1 .*\n)/, '$1- [ ] 1.2 More; verify with a test\n'));
	sample.git(sample.storeRoot, 'commit', '-qm', 'Add task 1.2', '--', tasksFile);
	await answerRun(stopped.runId, 'go on');
	assert.deepEqual(record(sample.changeDir, '002-section-1').differences.map(({ id }) => id), ['1-d2']);
});

test('7.5: a change of the documents during a wait clears the states of the batch', async () => {
	let asked = false;
	const { settings, sample } = setup({
		code: (_order, { codePath }) => (writeFileSync(join(codePath, `${Math.random()}.txt`), 'x'), { deviations: ['one'] }),
		review: ({ differences }) => ({ differences: differences.map(({ id }) => given(id, 'accepted')) }),
		decide: () => (asked ? undefined : ((asked = true), { verdict: 'stop' as const, question: 'Which port?' })),
	});
	const seen: string[][] = [];
	const { review } = agents;
	agents.review = (turn, input, answer) => (seen.push(input.differences.map(({ id }) => id)), review(turn, input, answer));
	const stopped = await startRun({ ...settings, checkpoints: [1] });
	const design = join(sample.changeDir, 'design.md');
	writeFileSync(design, `${readFileSync(design, 'utf8')}\nThe port is 3041.\n`);
	assert.match(JSON.stringify(await answerRun(stopped.runId, '3041')), /Checkpoint/);
	assert.deepEqual(seen, [['1-d1'], ['1-d1']]);
});

test('7.5: a document change after a failed commit sends the batch to the review again', async () => {
	const { settings, sample } = setup({
		code: (_order, { codePath }) => (writeFileSync(join(codePath, 'a.txt'), 'x'), { deviations: ['one'] }),
		review: ({ differences }) => ({ differences: differences.map(({ id }) => given(id, 'accepted')) }),
	});
	const hook = join(sample.repoPath, '.git', 'hooks', 'pre-commit');
	writeFileSync(hook, '#!/bin/sh\nexit 1\n', { mode: 0o755 });
	const stopped = await startRun({ ...settings, checkpoints: [1] });
	assert.ok(!existsSync(join(sample.changeDir, 'runs', '001-section-1', 'approved.json')));
	writeFileSync(hook, '#!/bin/sh\nexit 0\n', { mode: 0o755 });
	const design = join(sample.changeDir, 'design.md');
	writeFileSync(design, `${readFileSync(design, 'utf8')}\nThe port is 3041.\n`);
	const seen: string[][] = [];
	const { review } = agents;
	agents.review = (turn, input, answer) => (seen.push(input.differences.map(({ id }) => id)), review(turn, input, answer));
	assert.match(JSON.stringify(await answerRun(stopped.runId, 'fixed')), /Checkpoint/);
	assert.deepEqual(seen, [['1-d1']]);
	assert.deepEqual(states(sample.changeDir, '001-section-1'), [['1-d1', 'accepted', null]]);
});

test('7.5: after cleared states, the review reports a decided finding again, and the new verdict replaces the decision', async () => {
	const inputs: ReviewInput[] = [];
	const reviews: Review[] = [];
	const verdicts: string[][] = [];
	const { settings, sample } = setup({
		code: (_order, { codePath }) => (writeFileSync(join(codePath, 'a.txt'), 'x'), { deviations: ['one', 'two'] }),
		review: (input) => {
			if (input.section !== 1) return { differences: input.differences.map(({ id }) => given(id, 'accepted')) };
			const result = { findings: [contradiction('1-1'), contradiction('1-2')], notVerified: [], checks: [], differences: [given('1-d1', 'raised', '1-1'), given('1-d2', 'raised', '1-2')] };
			inputs.push(input);
			reviews.push(result);
			return result;
		},
		decide: (input) => {
			if (input.section !== 1) return;
			const reason = `verdict ${verdicts.length + 1}`;
			const answer: Verdict = {
				verdict: 'commit', fixes: [], amendments: [], documentStop: null, question: null, codeCommit: 'feat: section 1', storeCommit: 'Approve 1',
				decisions: [{ finding: '1-1', route: 'gap', reason }, { finding: '1-2', route: 'task', reason }],
				gaps: [{ finding: '1-1', title: 'A limit', gap: 'g', reason, lookAgain: 'later' }],
				newTasks: [{ finding: '1-2', place: 'change', number: '2.3', action: 'Do the rest', check: 'with a test', needs: [] }],
			};
			verdicts.push(checkVerdict(answer, input));
			return answer;
		},
	});
	const hook = join(sample.repoPath, '.git', 'hooks', 'pre-commit');
	writeFileSync(hook, '#!/bin/sh\nexit 1\n', { mode: 0o755 });
	const stopped = await startRun({ ...settings, checkpoints: [1] });
	writeFileSync(hook, '#!/bin/sh\nexit 0\n', { mode: 0o755 });
	const design = join(sample.changeDir, 'design.md');
	writeFileSync(design, `${readFileSync(design, 'utf8')}\nThe port is 3041.\n`);
	assert.match(JSON.stringify(await answerRun(stopped.runId, 'fixed')), /Checkpoint/);

	const [first, second] = inputs;
	assert.deepEqual(second!.differences.map(({ id }) => id), ['1-d1', '1-d2']);
	assert.deepEqual(second!.accepted.map(({ finding, ofBatch }) => [finding.id, ofBatch]), [['1-1', true], ['1-2', true]]);
	assert.doesNotMatch(reviewMessage(sample, first!), /One exception/);
	assert.match(reviewMessage(sample, second!), /- 1-1 Problem 1-1 \(gap, of this batch\)[\s\S]*One exception[\s\S]*with its old ID/);
	// A decision of an approved batch stays closed.
	const approved = { ...second!, accepted: second!.accepted.map((entry) => ({ ...entry, ofBatch: false })) };
	assert.doesNotMatch(reviewMessage(sample, approved), /One exception|of this batch/);
	assert.deepEqual(checkReview(reviews[1]!, second!), []);
	assert.deepEqual(verdicts, [[], []]);

	const { decisions, gaps, newTasks } = record(sample.changeDir, '001-section-1');
	assert.deepEqual(decisions.map(({ finding, reason }) => [finding, reason]), [['1-1', 'verdict 2'], ['1-2', 'verdict 2']]);
	assert.deepEqual(gaps.map(({ finding, reason }) => [finding, reason]), [['1-1', 'verdict 2']]);
	assert.deepEqual(newTasks.map(({ finding, number }) => [finding, number]), [['1-2', '2.3']]);
	assert.equal(readFileSync(join(sample.changeDir, 'gaps.md'), 'utf8').match(/^## 1-1:/gm)!.length, 1);
	assert.equal(readFileSync(join(sample.changeDir, 'tasks.md'), 'utf8').match(/Do the rest/g)!.length, 1);
});

import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { agents, answerRun, calls, finding, setup, startRun } from './testing/scripted.js';
import { checkReview, checkVerdict, type DecideInput, reviewMessage, type ReviewInput } from './roles.js';
import type { AnswerRecord, BatchRecord, CheckDecision, Review, ReviewCheck, Verdict } from './schemas.js';
import { parseTasks } from './tasks.js';

const read = <T>(changeDir: string, folder: string, name: string): T => JSON.parse(readFileSync(join(changeDir, 'runs', folder, name), 'utf8'));
const answers = (changeDir: string) => read<AnswerRecord[]>(changeDir, '001-section-1', 'answers.json');
const skip = (command: string, answer: string | null, findingId: string | null = null): ReviewCheck => ({ task: null, command, result: 'skipped', finding: findingId, answer });

/** The reviewer of section 1 cannot do the named checks until the user decides on them. It then skips the excused ones. */
function unverifiable(...names: string[]) {
	const made = setup({
		review: ({ section, answers, nextFinding }) => {
			if (section !== 1) return {};
			const newest = new Map(answers.filter(({ decision }) => decision).map((answer) => [answer.check, answer]));
			const notVerified = names.filter((name) => (newest.get(name)?.decision ?? 'run') === 'run').map((check) => ({ check, reason: 'no Docker' }));
			if (notVerified.length > 0) return { notVerified };
			const result: Pick<Review, 'findings' | 'checks'> = { findings: [], checks: [] };
			for (const [name, { id, decision }] of newest) {
				const findingId = decision === 'waive' ? null : `1-${nextFinding + result.findings.length}`;
				if (findingId) result.findings.push(finding(findingId, 'WARNING', `Not run: ${name}`));
				result.checks.push(skip(name!, id, findingId));
			}
			return result;
		},
		decide: ({ review, answers }) => {
			const chosen = review.checks.flatMap(({ finding: id, answer }) => (id ? [{ id, route: answers.find((entry) => entry.id === answer)!.decision as 'gap' | 'project' }] : []));
			return {
				decisions: chosen.map(({ id, route }) => ({ finding: id, route, reason: 'the user chose it' })),
				gaps: chosen.filter(({ route }) => route === 'gap').map(({ id }) => ({ finding: id, title: 'Not run', gap: 'g', reason: 'r', lookAgain: 'later' })),
				newTasks: chosen.filter(({ route }) => route === 'project').map(({ id }) => ({ finding: id, place: 'project' as const, number: null, action: 'Run it', check: 'with a run', needs: [] })),
			};
		},
	});
	const inputs: ReviewInput[] = [];
	const verdicts: string[][] = [];
	const { review, decide } = agents;
	agents.review = async (turn, input, answer) => {
		inputs.push(input);
		const result = await review(turn, input, answer);
		if (result.notVerified.length === 0) assert.deepEqual(checkReview(result, input), []);
		return result;
	};
	agents.decide = async (turn, input, answer) => {
		const verdict = await decide(turn, input, answer);
		verdicts.push(checkVerdict(verdict, input));
		return verdict;
	};
	return { ...made, inputs, verdicts };
}

for (const [decision, became] of [['waive', 'none'], ['gap', 'gap 1-1'], ['project', 'project task P1 (1-1)']] as const) {
	test(`8.1 and 8.5: the decision ${decision} goes from the unverified check to the report`, async () => {
		const { settings, sample, inputs, verdicts } = unverifiable('image build');
		const stopped = await startRun(settings);
		assert.ok(stopped.status === 'waiting', JSON.stringify(stopped));
		assert.match(stopped.question, /image build: no Docker[\s\S]*--decision[\s\S]*waive[\s\S]*gap[\s\S]*project[\s\S]*run/);
		assert.equal((await answerRun(stopped.runId, 'the CI builds it', decision)).status, 'done');

		const [entry] = answers(sample.changeDir);
		assert.deepEqual([entry!.kind, entry!.check, entry!.decision, entry!.answer], ['not-verified', 'image build', decision, 'the CI builds it']);
		assert.ok(verdicts.every((problems) => problems.length === 0), JSON.stringify(verdicts));
		assert.equal(read<BatchRecord>(sample.changeDir, '001-section-1', 'approved.json').skipped.length, 1);
		const final = inputs.at(-1)!;
		assert.deepEqual(final.skipped, [{ section: 1, check: 'image build', finding: decision === 'waive' ? null : '1-1', decision, reason: 'the CI builds it' }]);
		assert.match(reviewMessage(sample, final), /excused in earlier batches[\s\S]*image build/);
		const report = readFileSync(join(sample.changeDir, 'runs', 'report.md'), 'utf8');
		assert.ok(report.includes(`| 1 | image build | ${decision} | the CI builds it | ${became} |`), report);
	});
}

test('8.1: a decision without a reason continues the run', async () => {
	const { settings, sample } = unverifiable('image build');
	const stopped = await startRun(settings);
	assert.equal((await answerRun(stopped.runId, '', 'waive')).status, 'done');
	assert.equal(answers(sample.changeDir)[0]!.answer, '');
	assert.match(readFileSync(join(sample.changeDir, 'runs', 'report.md'), 'utf8'), /\| image build \| waive \| no reason given \| none \|/);
});

test('8.1: a text without a decision keeps the run waiting with the same question', async () => {
	const { settings, sample } = unverifiable('image build');
	const stopped = await startRun({ ...settings, checkpoints: [1] });
	assert.ok(stopped.status === 'waiting');
	calls.length = 0;
	const again = await answerRun(stopped.runId, 'waive it');
	assert.ok(again.status === 'waiting', JSON.stringify(again));
	assert.equal(again.question, stopped.question);
	assert.deepEqual(calls, []);
	assert.deepEqual(answers(sample.changeDir).map(({ answer, decision }) => [answer, decision]), [['waive it', null]]);
});

test('8.1: another question needs a text, and it ignores a decision', async () => {
	const { settings, sample } = setup({ code: (_order, { codePath }, answer) => (writeFileSync(join(codePath, 'a.txt'), 'x'), answer ? {} : { status: 'paused', tasksDone: [], question: 'Which port?' }) });
	const stopped = await startRun({ ...settings, checkpoints: [1] });
	calls.length = 0;
	assert.match(JSON.stringify(await answerRun(stopped.runId, '', 'waive')), /Which port/);
	assert.deepEqual(calls, []);
	assert.match(JSON.stringify(await answerRun(stopped.runId, '3041', 'waive')), /Checkpoint/);
	assert.deepEqual(answers(sample.changeDir).map(({ decision }) => decision), [null, null]);
});

test('8.1: two checks get two decisions without an agent between them', async () => {
	const { settings, sample } = unverifiable('image build', 'load test');
	const stopped = await startRun({ ...settings, checkpoints: [1] });
	calls.length = 0;
	const second = await answerRun(stopped.runId, 'CI', 'waive');
	assert.ok(second.status === 'waiting', JSON.stringify(second));
	assert.match(second.question, /load test: no Docker/);
	assert.doesNotMatch(second.question, /image build/);
	assert.deepEqual(calls, []);
	const seen: (string | null)[] = [];
	const { review } = agents;
	agents.review = (turn, input, answer) => (seen.push(answer), review(turn, input, answer));
	assert.match(JSON.stringify(await answerRun(stopped.runId, 'later', 'gap')), /Checkpoint/);
	assert.deepEqual(calls, ['review 1 r1', 'decide commit']);
	assert.deepEqual(seen, ['On the check "image build", the decision is waive. CI\nOn the check "load test", the decision is gap. later']);
	assert.deepEqual(answers(sample.changeDir).map(({ check, decision }) => [check, decision]), [['image build', 'waive'], ['load test', 'gap']]);
});

test('8.1: after run, the reviewer tries again, and the run asks again', async () => {
	const { settings, inputs } = unverifiable('image build');
	const stopped = await startRun({ ...settings, checkpoints: [1] });
	calls.length = 0;
	const again = await answerRun(stopped.runId, 'Docker runs now', 'run');
	assert.match(JSON.stringify(again), /image build: no Docker/);
	assert.deepEqual(calls, ['review 1 r1']);
	assert.doesNotMatch(reviewMessage({ change: 'c', store: 's', codePath: '/c', changeDir: '/d' }, inputs.at(-1)!), /excused these checks/);
});

const answer = (id: string, decision: CheckDecision, check = 'image build'): AnswerRecord => ({ id, kind: 'not-verified', phase: 'review', question: 'q', check, decision, answer: '', at: '2026-01-01T00:00:00.000Z', changedDocuments: [], document: null, findings: [] });
const input: ReviewInput = { section: 1, tasks: ['1.1'], round: 1, files: [], testResults: [], differences: [], answers: [], accepted: [], fixes: [], previous: [], nextFinding: 1, reopened: [], movedHere: [], skipped: [], gaps: [] };
const warning = finding('1-1', 'WARNING');
const problems = (checks: ReviewCheck[], given: AnswerRecord[], findings = [] as Review['findings'], changed: Partial<ReviewInput> = {}) =>
	checkReview({ findings, notVerified: [], checks, differences: [] }, { ...input, answers: given, ...changed }).join('; ');

test('8.2: a skipped check needs an answer with waive, gap or project', () => {
	assert.equal(problems([skip('image build', 'a1')], [answer('a1', 'waive')]), '');
	assert.match(problems([skip('image build', 'a1', '1-1')], [answer('a1', 'waive')], [warning]), /waived, so its "finding" is null/);
	for (const decision of ['gap', 'project'] as const) {
		assert.equal(problems([skip('image build', 'a1', '1-1')], [answer('a1', decision)], [warning]), '');
		assert.match(problems([skip('image build', 'a1')], [answer('a1', decision)]), /needs a finding with the severity WARNING/);
		assert.match(problems([skip('image build', 'a1', '1-1')], [answer('a1', decision)], [finding('1-1', 'CRITICAL')]), /severity WARNING/);
	}
	assert.match(problems([skip('image build', null)], []), /cannot be skipped/);
	assert.match(problems([skip('image build', 'a9')], []), /cannot be skipped/);
	assert.match(problems([skip('image build', 'a1')], [answer('a1', 'run')]), /cannot be skipped/);
	assert.match(problems([skip('image build', 'a1')], [answer('a1', 'waive'), answer('a2', 'run')]), /cannot be skipped/);
	assert.match(problems([], [answer('a1', 'waive')]), /a1 \(waive: image build\) needs exactly one check/);
	assert.match(problems([skip('x', 'a1', '1-1'), skip('y', 'a2', '1-1')], [answer('a1', 'gap', 'x'), answer('a2', 'gap', 'y')], [warning]), /stands for two skipped checks/);
});

test('8.2: in a later round, a skipped check can name a finding that has its route', () => {
	const accepted = (route: 'gap' | 'project', ofBatch = true) => ({ accepted: [{ finding: warning, decision: { finding: '1-1', route, reason: 'r' }, ofBatch }] });
	const check = [skip('image build', 'a1', '1-1')];
	assert.equal(problems(check, [answer('a1', 'gap')], [], accepted('gap')), '');
	assert.match(problems(check, [answer('a1', 'gap')], [], accepted('project')), /needs a finding/);
	assert.match(problems(check, [answer('a1', 'gap')], [], accepted('gap', false)), /needs a finding/);
});

const sections = parseTasks('## 1. A\n\n- [ ] 1.1 a\n');
const decided = (decision: CheckDecision, route: Verdict['decisions'][number]['route']) => {
	const withFinding = decision !== 'waive';
	const given: DecideInput = { section: 1, tasks: ['1.1'], round: 1, testResults: [], codeChanged: true, sections, documents: { design: '', task: '' }, answers: [answer('a1', decision)], review: { findings: withFinding ? [warning] : [], notVerified: [], checks: [skip('image build', 'a1', withFinding ? '1-1' : null)], differences: [] } };
	const verdict: Verdict = {
		verdict: 'commit', fixes: [], amendments: [], documentStop: null, question: null, codeCommit: 'feat: x', storeCommit: 'Approve',
		decisions: withFinding ? [{ finding: '1-1', route, reason: 'r', evidence: 'e' }] : [],
		gaps: withFinding && route === 'gap' ? [{ finding: '1-1', title: 't', gap: 'g', reason: 'r', lookAgain: 'later' }] : [],
		newTasks: withFinding && route === 'project' ? [{ finding: '1-1', place: 'project', number: null, action: 'a', check: 'c', needs: [] }] : [],
	};
	return checkVerdict(verdict, given).join('; ');
};

test('8.3: the finding of a skipped check gets only the route of the user, and the commit passes', () => {
	assert.equal(decided('gap', 'gap'), '');
	assert.equal(decided('project', 'project'), '');
	assert.equal(decided('waive', 'gap'), '');
	for (const [decision, route] of [['gap', 'project'], ['gap', 'reject'], ['project', 'gap']] as const) {
		assert.match(decided(decision, route), new RegExp(`its route is ${decision}, which the user chose`), `${decision} ${route}`);
	}
});

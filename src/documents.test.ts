import assert from 'node:assert/strict';
import { chmodSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { agents, answerRun, calls, finding, setup, startRun } from './testing/scripted.js';
import { checkReview, checkVerdict, type DecideInput, reviewMessage, type ReviewInput } from './roles.js';
import type { Amendment, AnswerRecord, BatchRecord, Finding, Verdict } from './schemas.js';
import { parseTasks } from './tasks.js';
import { renderReport } from './templates.js';

const read = <T>(changeDir: string, folder: string, name: string): T => JSON.parse(readFileSync(join(changeDir, 'runs', folder, name), 'utf8'));
const text = (changeDir: string, name: string) => readFileSync(join(changeDir, name), 'utf8');

const amendment = (document: Amendment['document'], old: string, changed: Partial<Amendment> = {}): Amendment => ({ finding: '1-1', document, old, new: `not ${old}`, reason: 'the library differs', evidence: 'the types of the library', ...changed });
const contradiction = (id: string, contradicts: Finding['contradicts'], severity: Finding['severity'] = 'WARNING'): Finding => ({ ...finding(id, severity), contradicts });

const documents = {
	design: '# Design\n\n### D1\n\nUse the field\n`port`.\n\n## Corrections\n\n### 1-9: task text\n\n- Old: call run\n- New: call start\n',
	task: '## 1. A\n\n- [ ] 1.1 Read the field `host`\n',
};
const amended = (contradicts: Finding['contradicts'], amendments: Amendment[], severity: Finding['severity'] = 'WARNING') => {
	const input: DecideInput = { section: 1, tasks: ['1.1'], round: 1, testResults: [], codeChanged: true, sections: parseTasks(documents.task), documents, answers: [], review: { findings: [contradiction('1-1', contradicts, severity)], notVerified: [], checks: [], differences: [] } };
	const verdict: Verdict = { verdict: 'commit', decisions: [{ finding: '1-1', route: 'amend', reason: 'r' }], fixes: [], gaps: [], newTasks: [], amendments, documentStop: null, codeCommit: 'feat: x', storeCommit: 'Approve', question: null };
	return checkVerdict(verdict, input).join('; ');
};
const design = amendment('design', 'Use the field `port`.');
const task = amendment('task', 'Read the field `host`');

test('9.1: a valid amendment passes, also of both documents and of an earlier correction', () => {
	assert.equal(amended(['task'], [task]), '');
	assert.equal(amended(['design'], [design]), '');
	assert.equal(amended(['design', 'task'], [design, task]), '');
	assert.equal(amended(['task'], [task, amendment('task', '1.1  Read the\nfield')]), '');
	assert.equal(amended(['task'], [amendment('task', 'call start')]), '');
});

test('9.1: the route amend has limits', () => {
	assert.match(amended(['design', 'task'], [design]), /needs an entry in amendments for the document task/);
	assert.match(amended(['design'], [design, task]), /does not contradict the document task/);
	assert.match(amended(['task'], []), /needs an entry in amendments/);
	assert.match(amended(['task'], [{ ...task, evidence: ' ' }]), /needs evidence/);
	assert.match(amended(['task'], [amendment('task', 'Read the field `user`')]), /"old" must quote a statement of tasks\.md/);
	assert.match(amended(['task'], [amendment('task', '')]), /"old" must quote/);
	assert.match(amended(['design'], [amendment('design', 'Read the field `host`')]), /statement of design\.md/);
	assert.match(amended(['task'], [task], 'CRITICAL'), /CRITICAL, so the route amend is not allowed/);
	for (const contradicts of [['spec', 'design'], ['spec'], ['proposal', 'task'], []] as Finding['contradicts'][]) {
		assert.match(amended(contradicts, [design]), /contradicts only the design or a task text/, contradicts.join());
	}
});

test('9.1: an amendment needs the route amend, and documentStop needs the verdict stop', () => {
	const input: DecideInput = { section: 1, tasks: ['1.1'], round: 1, testResults: [], codeChanged: true, sections: parseTasks(documents.task), documents, answers: [], review: { findings: [], notVerified: [], checks: [], differences: [] } };
	const base: Verdict = { verdict: 'commit', decisions: [], fixes: [], gaps: [], newTasks: [], amendments: [], documentStop: null, codeCommit: 'feat: x', storeCommit: 'Approve', question: null };
	assert.match(checkVerdict({ ...base, amendments: [task] }, input).join(), /does not have the route amend/);
	assert.match(checkVerdict({ ...base, documentStop: { document: 'spec', findings: ['1-1'] } }, input).join(), /only the verdict stop/);
	const stop: Verdict = { ...base, verdict: 'stop', question: 'q' };
	assert.deepEqual(checkVerdict(stop, input), []);
	for (const findings of [[], ['1-1']]) assert.match(checkVerdict({ ...stop, documentStop: { document: 'spec', findings } }, input).join(), /must name at least one finding/);
});

const DESIGN_STATEMENT = 'Use plain ES modules and `node:test`.';
/** The arbiter amends the design in each section, for one finding. */
function amending() {
	return setup({
		review: ({ section }) => (section === 'final' ? {} : { findings: [contradiction(`${section}-1`, ['design'])] }),
		decide: ({ section, review }) =>
			review.findings.length === 0
				? undefined
				: { decisions: [{ finding: `${section}-1`, route: 'amend', reason: 'r' }], amendments: [amendment('design', DESIGN_STATEMENT, { finding: `${section}-1`, new: `Statement of section ${section}.` })] },
	});
}
const failStoreCommit = (storeRoot: string) => {
	const hook = join(storeRoot, '.git', 'hooks', 'pre-commit');
	writeFileSync(hook, '#!/bin/sh\nexit 1\n');
	chmodSync(hook, 0o755);
	return () => rmSync(hook);
};

test('9.2: a first and a second correction go to design.md, beside the original text', async () => {
	const { settings, sample } = amending();
	const original = text(sample.changeDir, 'design.md');
	assert.equal((await startRun(settings)).status, 'done');
	const written = text(sample.changeDir, 'design.md');
	assert.ok(written.startsWith(original.trimEnd()), written);
	assert.equal(written.match(/^## Corrections$/gm)!.length, 1);
	assert.match(written, /### 1-1: design\n\n- Old: Use plain ES modules and `node:test`\.\n- New: Statement of section 1\.\n- Reason: the library differs\.\n- Evidence: the types of the library\.\n\n### 2-1: design\n\n[\s\S]*Statement of section 2/);
	assert.equal(read<BatchRecord>(sample.changeDir, '001-section-1', 'approved.json').amendments.length, 1);
	assert.match(sample.git(sample.storeRoot, 'log', '-p', '--reverse', '--', 'openspec/changes/greet/design.md'), /\+## Corrections/);
	assert.match(text(sample.changeDir, 'runs/report.md'), /\| 1-1 \| 1 \| design \| Use plain ES modules/);
});

test('9.2: a change without design.md gets one, and a failed commit restores the state', async () => {
	const { settings, sample } = amending();
	const file = join(sample.changeDir, 'design.md');
	rmSync(file);
	sample.git(sample.storeRoot, 'commit', '-qam', 'Remove the design');
	const repair = failStoreCommit(sample.storeRoot);
	const stopped = await startRun({ ...settings, checkpoints: [1] });
	assert.match(JSON.stringify(stopped), /commit of section 1.*failed/);
	assert.equal(existsSync(file), false);
	repair();
	assert.ok(stopped.status === 'waiting');
	assert.match(JSON.stringify(await answerRun(stopped.runId, 'again')), /Checkpoint/);
	const written = text(sample.changeDir, 'design.md');
	assert.match(written, /^# Design\n\n## Corrections\n/);
	assert.equal(written.match(/### 1-1: design/g)!.length, 1);
});

test('9.2: a failed commit restores an existing design.md', async () => {
	const { settings, sample } = amending();
	const original = text(sample.changeDir, 'design.md');
	failStoreCommit(sample.storeRoot);
	assert.match(JSON.stringify(await startRun(settings)), /commit of section 1.*failed/);
	assert.equal(text(sample.changeDir, 'design.md'), original);
});

const TASK_STATEMENT = 'Add `greet` in `src/greet.js`';
/**
 * Round 1 gives 1-1 the route amend and 1-2 the route fix, and the implementer asks in round 2.
 * `fail` makes the first commit fail before the code commit, in place of the fix round.
 */
async function waitingWithAmendment(amendments: Amendment[], fail = false) {
	const inputs: ReviewInput[] = [];
	const made = setup({
		code: ({ round }, { codePath }, answer) => {
			writeFileSync(join(codePath, `round-${round}.txt`), 'x');
			return round === 2 && !answer ? { status: 'paused', tasksDone: [], question: 'Which port?' } : {};
		},
		review: (input) => {
			if (input.section !== 1) return {};
			inputs.push(input);
			if (inputs.length > 1) return {};
			return { findings: [contradiction('1-1', ['design', 'task']), ...(fail ? [] : [finding('1-2', 'WARNING')])] };
		},
		decide: ({ review }) => {
			if (!review.findings[0]) return undefined;
			const amend = { finding: '1-1', route: 'amend' as const, reason: 'r' };
			if (fail) return { decisions: [amend], amendments };
			return { verdict: 'fix', decisions: [amend, { finding: '1-2', route: 'fix', reason: 'r' }], fixes: [{ finding: '1-2', task: null, action: 'a', doneWhen: 'd' }], amendments };
		},
	});
	const hook = join(made.sample.repoPath, '.git', 'hooks', 'pre-commit');
	if (fail) {
		writeFileSync(hook, '#!/bin/sh\nexit 1\n');
		chmodSync(hook, 0o755);
	}
	const stopped = await startRun({ ...made.settings, checkpoints: [1] });
	assert.ok(stopped.status === 'waiting', JSON.stringify(stopped));
	assert.match(stopped.question, fail ? /commit of section 1.*failed/ : /Which port/);
	if (fail) rmSync(hook);
	const answer = async () => assert.match(JSON.stringify(await answerRun(stopped.runId, 'go on')), /Checkpoint/);
	return { ...made, inputs, answer };
}
const replace = (changeDir: string, name: string, old: string, changed: string) => {
	const before = text(changeDir, name);
	assert.ok(before.includes(old), before);
	writeFileSync(join(changeDir, name), before.replace(old, changed));
};
const approved = (changeDir: string) => read<BatchRecord>(changeDir, '001-section-1', 'approved.json');
const designAmendment = amendment('design', DESIGN_STATEMENT, { new: 'New design.' });
const taskAmendment = amendment('task', TASK_STATEMENT, { new: 'New task.' });

function assertDropped(input: ReviewInput, changeDir: string) {
	assert.deepEqual(input.accepted.filter(({ finding }) => finding.id === '1-1'), []);
	assert.deepEqual(input.reopened.map(({ id }) => id), ['1-1']);
	assert.doesNotMatch(text(changeDir, 'design.md'), /## Corrections/);
	const record = approved(changeDir);
	assert.deepEqual(record.amendments, []);
	assert.ok(record.decisions.every(({ route }) => route !== 'amend'), JSON.stringify(record.decisions));
}

test('9-1: an edit of the amended statement drops the amendment, and the review can report the finding again', async () => {
	const { sample, inputs, answer } = await waitingWithAmendment([designAmendment]);
	replace(sample.changeDir, 'design.md', DESIGN_STATEMENT, 'Use CommonJS.');
	const edited = text(sample.changeDir, 'design.md');
	await answer();
	const second = inputs.at(-1)!;
	assertDropped(second, sample.changeDir);
	assert.equal(text(sample.changeDir, 'design.md'), edited);
	assert.match(reviewMessage(sample, second), /decision "amend" on these findings is void[\s\S]*"id": "1-1"/);
	const again = { findings: [contradiction('1-1', ['design'])], notVerified: [], checks: [], differences: [] };
	assert.deepEqual(checkReview(again, second), []);
});

test('9-1: an edit elsewhere keeps the amendment', async () => {
	const { sample, inputs, answer } = await waitingWithAmendment([designAmendment]);
	replace(sample.changeDir, 'design.md', 'Errors are exceptions', 'Errors are thrown');
	await answer();
	const second = inputs.at(-1)!;
	assert.deepEqual(second.accepted.map(({ finding, decision }) => [finding.id, decision.route]), [['1-1', 'amend']]);
	assert.deepEqual(second.reopened, []);
	assert.match(text(sample.changeDir, 'design.md'), /## Corrections[\s\S]*- New: New design\./);
	assert.equal(approved(sample.changeDir).amendments.length, 1);
});

test('9-1: a finding with two amendments loses both when one statement is gone', async () => {
	const { sample, inputs, answer } = await waitingWithAmendment([designAmendment, taskAmendment]);
	replace(sample.changeDir, 'tasks.md', TASK_STATEMENT, 'Add `greet` in `src/hello.js`');
	await answer();
	assertDropped(inputs.at(-1)!, sample.changeDir);
});

test('9-1: an edit after a failed commit without a code commit drops the stale amendment', async () => {
	const { sample, inputs, answer } = await waitingWithAmendment([designAmendment], true);
	replace(sample.changeDir, 'design.md', DESIGN_STATEMENT, 'Use CommonJS.');
	await answer();
	assert.equal(inputs.length, 2);
	assertDropped(inputs.at(-1)!, sample.changeDir);
});

test('9.3: a wrong spec stops the run, and after the correction the review runs again', async () => {
	const wrong = 'with the spaces around the name removed';
	const corrected = 'without the spaces around the name';
	const seen: string[] = [];
	const { settings, sample } = setup({
		review: ({ section }, { changeDir }) => {
			if (section !== 1) return {};
			const spec = text(changeDir, 'specs/greeting/spec.md');
			seen.push(spec.includes(corrected) ? 'corrected' : 'wrong');
			return spec.includes(corrected) ? {} : { findings: [contradiction('1-1', ['spec'], 'CRITICAL')] };
		},
		decide: ({ review }) => (review.findings[0] ? { verdict: 'stop', question: 'Which text is right?', documentStop: { document: 'spec', findings: ['1-1'] } } : undefined),
	});
	const stopped = await startRun({ ...settings, checkpoints: [1] });
	assert.ok(stopped.status === 'waiting', JSON.stringify(stopped));
	assert.match(stopped.question, /^The spec is wrong: 1-1 Problem 1-1\nThe arbiter asks: Which text is right\?/);

	const file = join(sample.changeDir, 'specs', 'greeting', 'spec.md');
	writeFileSync(file, text(sample.changeDir, 'specs/greeting/spec.md').replace(wrong, corrected));
	calls.length = 0;
	assert.match(JSON.stringify(await answerRun(stopped.runId, 'the scenario is right')), /Checkpoint/);
	assert.deepEqual(calls, ['review 1 r1', 'decide commit']);
	assert.deepEqual(seen, ['wrong', 'corrected']);
	const [entry] = read<AnswerRecord[]>(sample.changeDir, '001-section-1', 'answers.json');
	assert.deepEqual([entry!.kind, entry!.document, entry!.findings, entry!.changedDocuments], ['document', 'spec', ['1-1'], ['specs/greeting/spec.md']]);
	assert.match(text(sample.changeDir, 'runs/report.md'), /\| 1 \| 1-1 \| The spec is wrong: .*Which text is right\?.*\| the scenario is right \| specs\/greeting\/spec\.md \|/);
});

test('9.3: another stop of the arbiter has no document', async () => {
	let asked = false;
	const { settings, sample } = setup({ decide: () => (asked ? undefined : ((asked = true), { verdict: 'stop', question: 'What now?' })) });
	const stopped = await startRun({ ...settings, checkpoints: [1] });
	await answerRun((stopped as { runId: string }).runId, 'go on');
	const [entry] = read<AnswerRecord[]>(sample.changeDir, '001-section-1', 'answers.json');
	assert.deepEqual([entry!.kind, entry!.document, entry!.findings], ['problem', null, []]);
});

type Answered = BatchRecord & { answers: AnswerRecord[] };
const record = (changed: Partial<Answered> = {}): Answered => ({ section: 1, tasks: ['1.1'], rounds: 1, findings: [], decisions: [], newTasks: [], gaps: [], amendments: [], differences: [], skipped: [], codeCommit: null, note: null, answers: [], ...changed });
const answered = (kind: AnswerRecord['kind'], changedDocuments: string[]): AnswerRecord => ({
	id: 'a1', kind, phase: 'decide', question: 'Which | text?\nSay.', check: null, decision: null, answer: 'the scenario', at: '2026-01-01T00:00:00.000Z', changedDocuments,
	document: kind === 'document' ? 'spec' : null, findings: kind === 'document' ? ['1-1'] : [],
});
const section = (...records: Answered[]) => renderReport('x', records, []).split('## Document changes')[1]!.split('\n## ')[0]!;

test('9.5: the report shows each amendment', () => {
	const shown = section(record({ amendments: [amendment('task', 'a | b')] }));
	assert.match(shown, /\| 1-1 \| 1 \| task \| a \\\| b \| not a \\\| b \| the library differs \| the types of the library \|/);
});

test('9.5: the report shows a stop with and without a change', () => {
	const changed = section(record({ answers: [answered('document', ['specs/greeting/spec.md'])] }));
	assert.match(changed, /\| 1 \| 1-1 \| Which \\\| text\? Say\. \| the scenario \| specs\/greeting\/spec\.md \|/);
	assert.match(section(record({ answers: [answered('document', [])] })), /\| the scenario \| no document changed \|/);
});

test('9.5: the report shows an edit of a spec or the proposal without such a stop', () => {
	const shown = section(record({ answers: [answered('checkpoint', ['design.md', 'proposal.md'])] }));
	assert.match(shown, /\| 1 \| none \| Which \\\| text\? Say\. \| the scenario \| proposal\.md \|/);
});

test('9.5: the report has "None." without an amendment, a stop or an edit of a spec or the proposal', () => {
	assert.match(section(record({ answers: [answered('problem', ['design.md', 'tasks.md']), answered('checkpoint', [])] })), /\n\nNone\.\n$/);
});

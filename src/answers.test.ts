import assert from 'node:assert/strict';
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { agents, answerRun, calls, finding, fixOne, setup, startRun } from './testing/scripted.js';
import { reviewMessage, type ReviewInput } from './roles.js';
import type { AnswerRecord } from './schemas.js';

const read = (changeDir: string, folder: string): AnswerRecord[] => JSON.parse(readFileSync(join(changeDir, 'runs', folder, 'answers.json'), 'utf8'));
/** The implementer asks each question in turn, in task 1.1. */
const asks = (...questions: string[]) =>
	setup({
		code: ({ tasks }, { codePath }) => {
			writeFileSync(join(codePath, `${tasks[0]}.txt`), 'x');
			const question = tasks[0] === '1.1' ? questions.shift() : undefined;
			return question ? { status: 'paused', tasksDone: [], question } : {};
		},
	});

test('the records of a batch hold each question and answer in their order', async () => {
	const { settings, sample } = asks('Which port?', 'Which host?');
	const stopped = await startRun({ ...settings, checkpoints: [1] });
	await answerRun(stopped.runId, '3041');
	const { at, ...entry } = read(sample.changeDir, '001-section-1')[0]!;
	assert.ok(!Number.isNaN(Date.parse(at)), at);
	assert.deepEqual(entry, { id: 'a1', kind: 'problem', phase: 'implement', question: 'The implementer asks: Which port?', check: null, decision: null, answer: '3041', changedDocuments: [], document: null, findings: [] });

	assert.match(JSON.stringify(await answerRun(stopped.runId, 'localhost')), /Checkpoint: section 1/);
	assert.deepEqual(read(sample.changeDir, '001-section-1').map(({ id, answer }) => [id, answer]), [['a1', '3041'], ['a2', 'localhost']]);
	assert.match(sample.git(sample.storeRoot, 'show', '--name-only', '--format=', 'HEAD'), /001-section-1\/answers\.json/);
});

test('an answer at a checkpoint goes to the batch before it', async () => {
	const { settings, sample } = setup({});
	const stopped = await startRun({ ...settings, checkpoints: [2] });
	assert.equal((await answerRun(stopped.runId, 'looks good')).status, 'done');
	const answers = read(sample.changeDir, '002-section-2');
	assert.deepEqual(answers.map(({ id, kind, answer }) => [id, kind, answer]), [['a1', 'checkpoint', 'looks good']]);
	assert.match(answers[0]!.question, /^Checkpoint: section 2/);
	// The next store commit takes the answer with it.
	assert.equal(sample.git(sample.storeRoot, 'status', '--porcelain'), '');
});

test('an answer to a question without a batch goes to runs/answers.json', async () => {
	const { settings, sample } = setup({});
	const { pickBatch } = agents;
	let fail = true;
	agents.pickBatch = async (...args) => {
		if (!fail) return pickBatch(...args);
		fail = false;
		throw new Error('no pick');
	};
	const stopped = await startRun({ ...settings, checkpoints: [1] });
	await answerRun(stopped.runId, 'again');
	assert.deepEqual(read(sample.changeDir, '.').map(({ phase, answer }) => [phase, answer]), [['pick', 'again']]);
});

test('a refused answer is on record, with the changed document', async () => {
	const { settings, sample } = asks('Which port?');
	const stopped = await startRun({ ...settings, checkpoints: [1] });
	const file = join(sample.changeDir, 'specs', 'greeting', 'spec.md');
	const spec = readFileSync(file, 'utf8');
	writeFileSync(file, `${spec}\n### Requirement: Wave\n\nThe library SHALL wave.\n`);
	assert.match(JSON.stringify(await answerRun(stopped.runId, 'first')), /openspec validate failed/);
	writeFileSync(file, spec);
	assert.match(JSON.stringify(await answerRun(stopped.runId, 'second')), /Checkpoint/);
	const answers = read(sample.changeDir, '001-section-1');
	assert.deepEqual(answers.map(({ answer, changedDocuments }) => [answer, changedDocuments]), [['first', ['specs/greeting/spec.md']], ['second', []]]);
	assert.match(answers[1]!.question, /^openspec validate failed[\s\S]*Which port\?$/);
});

test('a document that the user changes and commits during a wait is named', async () => {
	const { settings, sample } = asks('Which port?');
	const stopped = await startRun({ ...settings, checkpoints: [1] });
	const design = join(sample.changeDir, 'design.md');
	writeFileSync(design, `${readFileSync(design, 'utf8')}\nThe port is 3041.\n`);
	sample.git(sample.storeRoot, 'commit', '-qm', 'Name the port', '--', design);
	assert.match(JSON.stringify(await answerRun(stopped.runId, '3041')), /Checkpoint/);
	assert.deepEqual(read(sample.changeDir, '001-section-1')[0]!.changedDocuments, ['design.md']);
});

test('an answer without the change folder is on record when the folder is back', async () => {
	const { settings, sample } = asks('Which port?');
	const stopped = await startRun({ ...settings, checkpoints: [1] });
	const away = join(sample.root, 'away');
	renameSync(sample.changeDir, away);
	calls.length = 0;
	assert.match(JSON.stringify(await answerRun(stopped.runId, 'first')), /cannot be read/);
	assert.equal(existsSync(sample.changeDir), false);
	assert.deepEqual(calls, []);
	const between = new Date().toISOString();
	renameSync(away, sample.changeDir);

	const { implement } = agents;
	const seen: string[][] = [];
	agents.implement = (...args) => (seen.push(read(sample.changeDir, '001-section-1').map(({ answer }) => answer)), implement(...args));
	await new Promise((resolve) => setTimeout(resolve, 5));
	assert.match(JSON.stringify(await answerRun(stopped.runId, 'second')), /Checkpoint/);
	assert.deepEqual(seen, [['first', 'second']]);
	const answers = read(sample.changeDir, '001-section-1');
	assert.deepEqual(answers.map(({ id, answer }) => [id, answer]), [['a1', 'first'], ['a2', 'second']]);
	assert.ok(answers[0]!.at <= between && answers[1]!.at > between, JSON.stringify(answers.map(({ at }) => at)));
});

test('a broken answers.json keeps the run waiting until it is corrected', async () => {
	const { settings, sample } = asks('Which port?');
	const stopped = await startRun({ ...settings, checkpoints: [1] });
	const file = join(sample.changeDir, 'runs', '001-section-1', 'answers.json');
	writeFileSync(file, 'not JSON');
	calls.length = 0;
	const refused = await answerRun(stopped.runId, 'first');
	assert.ok(refused.status === 'waiting', JSON.stringify(refused));
	assert.match(refused.question, /^The answer cannot be saved in .*answers\.json/);
	assert.deepEqual(calls, []);
	assert.equal(readFileSync(file, 'utf8'), 'not JSON');

	writeFileSync(file, '[]');
	assert.match(JSON.stringify(await answerRun(stopped.runId, 'second')), /Checkpoint/);
	assert.deepEqual(read(sample.changeDir, '001-section-1').map(({ answer }) => answer), ['first', 'second']);
});

test('the review of round 2 gets the question and the answer of round 1', async () => {
	let asked = false;
	const { settings, sample } = setup({
		code: ({ tasks, round }, { codePath }) => {
			writeFileSync(join(codePath, `${tasks[0]}-${round}.txt`), 'x');
			if (asked) return {};
			asked = true;
			return { status: 'paused', tasksDone: [], question: 'Which port?' };
		},
		review: ({ section, round }) => (section === 1 && round === 1 ? { findings: [finding('1-1', 'WARNING')] } : {}),
		decide: ({ review }) => (review.findings[0] ? fixOne('1-1') : undefined),
	});
	const { review } = agents;
	const inputs: ReviewInput[] = [];
	agents.review = (turn, input, answer) => (inputs.push(input), review(turn, input, answer));
	const stopped = await startRun({ ...settings, checkpoints: [1] });
	await answerRun(stopped.runId, '3041');
	const second = inputs.find(({ round }) => round === 2)!;
	assert.deepEqual(second.answers.map(({ question, answer }) => [question, answer]), [['The implementer asks: Which port?', '3041']]);
	assert.match(reviewMessage(sample, second), /Which port\?[\s\S]*"answer": "3041"/);
});

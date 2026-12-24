import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { agents, finding, fixOne, setup, startRun } from './testing/scripted.js';
import { checkPick, reviewMessage, type ReviewInput } from './roles.js';
import type { Gap, WorkOrder } from './schemas.js';
import { parseTasks } from './tasks.js';
import { appendGaps, type GapEntry, parseGaps, renderGap } from './templates.js';

const entry = (id: string, title: string): Gap => ({ finding: id, title, gap: `no ${title}`, reason: 'the spec holds', lookAgain: `when ${title} matters` });
const render = (id: string, title: string) => renderGap(entry(id, title), finding(id, 'WARNING'));
const first = render('1-1', 'limit');
const second = render('1-2', 'code');
const third = render('final-1', 'log');
const GAPS = appendGaps(null, [first, second, third])!;

test('6.1: parseGaps reads back the rendered gaps', () => {
	assert.deepEqual(parseGaps(GAPS), [
		{ id: '1-1', text: first.trimEnd() },
		{ id: '1-2', text: second.trimEnd() },
		{ id: 'final-1', text: third.trimEnd() },
	]);
});

test('6.1: parseGaps reads a file that the user edited', () => {
	const edited = [
		'# Documented gaps',
		'A note of the user.',
		'## 1-2: A new title',
		'- Gap: a longer text\n  on two lines.',
		'### Detail\nMore text.',
		'## Notes',
		'This is no gap.',
		'## 2-1',
		'- Look again: never.',
	].join('\r\n\r\n');
	assert.deepEqual(parseGaps(edited), [
		{ id: '1-2', text: '## 1-2: A new title\n\n- Gap: a longer text\n  on two lines.\n\n### Detail\nMore text.' },
		{ id: '2-1', text: '## 2-1\n\n- Look again: never.' },
	]);
	assert.deepEqual(parseGaps(''), []);
});

const sections = parseTasks('## 1. A\n\n- [ ] 1.1 a\n');
const pick = (...ids: string[]) => ({ section: 1, tasks: ['1.1'], gaps: ids.map((id) => ({ finding: id, reason: 'r' })) });

test('6.2: a pick can name only the gaps of gaps.md', () => {
	assert.deepEqual(checkPick(pick('1-2'), sections, parseGaps(GAPS)), []);
	assert.deepEqual(checkPick(pick(), sections, []), []);
	assert.deepEqual(checkPick(pick('1-2', '9-9'), sections, parseGaps(GAPS)), ['gaps.md has no gap with the ID 9-9']);
	assert.match(checkPick({ ...pick(), tasks: ['1.2'] }, sections, [])[0]!, /not the first section/);
});

/** A run whose arbiter selects `select` for section 1. It records what the arbiter and the other agents get. */
function withGaps(gaps: string | null, select: string[]) {
	const made = setup({
		review: ({ section, round }) => (section === 1 && round === 1 ? { findings: [finding('1-3', 'WARNING')] } : {}),
		decide: ({ review }) => (review.findings[0] ? fixOne('1-3') : undefined),
	});
	if (gaps) {
		writeFileSync(join(made.sample.changeDir, 'gaps.md'), gaps);
		made.sample.git(made.sample.storeRoot, 'add', '-A');
		made.sample.git(made.sample.storeRoot, 'commit', '-qm', 'Add gaps');
	}
	const offered: GapEntry[][] = [];
	const orders: WorkOrder[] = [];
	const reviews: ReviewInput[] = [];
	const records: unknown[] = [];
	const { pickBatch, implement, review } = agents;
	agents.pickBatch = async (turn, found, known) => {
		offered.push(known);
		const picked = await pickBatch(turn, found, known);
		return picked.section === 1 ? { ...picked, gaps: select.map((id) => ({ finding: id, reason: `${id} matters` })) } : picked;
	};
	agents.implement = (turn, order, answer) => {
		// The record of the batch is there before the implementer starts.
		const folder = order.tasks[0] === '1.1' ? '001-section-1' : '002-section-2';
		records.push(JSON.parse(readFileSync(join(made.sample.changeDir, 'runs', folder, 'batch.json'), 'utf8')).gaps);
		orders.push(order);
		return implement(turn, order, answer);
	};
	agents.review = (turn, input, answer) => (reviews.push(input), review(turn, input, answer));
	return { ...made, offered, orders, reviews, records };
}

test('6.2: batch.json holds the selection with its reasons', async () => {
	const { settings, offered, records } = withGaps(GAPS, ['1-2']);
	assert.equal((await startRun(settings)).status, 'done');
	assert.deepEqual(offered[0]!.map(({ id }) => id), ['1-1', '1-2', 'final-1']);
	assert.deepEqual(records, [[{ finding: '1-2', reason: '1-2 matters' }], [{ finding: '1-2', reason: '1-2 matters' }], []]);
});

test('6.2: a change without gaps.md starts with an empty selection', async () => {
	const { settings, offered, orders, reviews, records } = withGaps(null, []);
	assert.equal((await startRun(settings)).status, 'done');
	assert.deepEqual(offered, [[], []]);
	assert.deepEqual(records, [[], [], []]);
	assert.ok([...orders, ...reviews].every(({ gaps }) => gaps.length === 0));
});

test('6.3: the agents get the selected gaps in each round, and the final review gets all', async () => {
	const { settings, sample, orders, reviews } = withGaps(GAPS, ['1-2']);
	assert.equal((await startRun(settings)).status, 'done');
	const selected = [second.trimEnd()];
	assert.deepEqual(orders.map(({ tasks, round, gaps }) => [tasks[0], round, gaps]), [['1.1', 1, selected], ['1.1', 2, selected], ['2.1', 1, []]]);
	assert.deepEqual(reviews.map(({ section, round, gaps }) => [section, round, gaps]), [
		[1, 1, selected],
		[1, 2, selected],
		[2, 1, []],
		['final', 0, [first, second, third].map((text) => text.trimEnd())],
	]);
	const message = reviewMessage(sample, reviews[1]!);
	for (const part of ['## 1-2: code', 'no code.', 'the spec holds.', 'Look again: when code matters.']) assert.ok(message.includes(part), part);
	assert.ok(!message.includes('## 1-1'));
});

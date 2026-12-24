import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { setup, startRun } from './testing/scripted.js';
import { checkVerdict, type DecideInput } from './roles.js';
import type { Verdict } from './schemas.js';

const verdict = (codeCommit: string | null): Verdict => ({ verdict: 'commit', decisions: [], fixes: [], gaps: [], newTasks: [], amendments: [], documentStop: null, codeCommit, storeCommit: 'Approve', question: null });
const input = (codeChanged: boolean): DecideInput => ({ section: 1, tasks: ['1.1'], round: 1, testResults: [], codeChanged, sections: [], documents: { design: '', task: '' }, answers: [], review: { findings: [], notVerified: [], checks: [], differences: [] } });

test('10.1: a batch without a change has no message for the code commit', () => {
	assert.deepEqual(checkVerdict(verdict(null), input(false)), []);
	assert.deepEqual(checkVerdict(verdict('feat: x'), input(true)), []);
});

test('10.1: a message without a change goes back', () => {
	for (const message of ['feat: x', '']) assert.match(checkVerdict(verdict(message), input(false)).join(), /changed no code, so codeCommit is null/);
});

test('10.1: a change without a message goes back', () => {
	for (const message of [null, ' ']) assert.match(checkVerdict(verdict(message), input(true)).join(), /needs codeCommit/);
});

test('10.1: the arbiter learns if the batch changed the code, and a batch without a change gets only the store commit', async () => {
	const changed: boolean[] = [];
	const { sample, settings, subjects } = setup({
		code: ({ tasks }, { codePath }) => {
			if (tasks[0] === '2.1') writeFileSync(join(codePath, 'code.txt'), 'x');
		},
		decide: (given) => {
			changed.push(given.codeChanged);
		},
	});
	const result = await startRun(settings);
	assert.equal(result.status, 'done', JSON.stringify(result));
	// The final review changes nothing after the commits of the sections.
	assert.deepEqual(changed, [false, true, false]);
	assert.deepEqual(subjects(sample.codePath), ['feat: section 2']);
	assert.deepEqual(subjects(sample.storeRoot), ['Add change greet', 'Approve 1', 'Approve 2', 'Approve final']);
});

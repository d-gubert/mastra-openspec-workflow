import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkReview, checkVerdict, type DecideInput, type ReviewInput } from './roles.js';
import type { Decision, Finding, Review, Verdict } from './schemas.js';
import { parseTasks } from './tasks.js';

// The rules that send an answer of the reviewer or the arbiter back. Other test files have the rules of differences, skipped checks and amendments.
const finding = (id: string, severity: Finding['severity'] = 'WARNING', task: string | null = null): Finding => ({ id, severity, task, title: 't', evidence: 'e', recommendation: 'r', contradicts: [] });
const clean: Review = { findings: [], notVerified: [], checks: [], differences: [] };
const failed = { task: null, command: 'npm test', result: 'fail' as const };

test('a review has only its own findings, tasks and IDs', () => {
	const input: ReviewInput = { section: 1, tasks: ['1.1'], round: 1, files: [], testResults: [], differences: [], answers: [], accepted: [], fixes: [], previous: [finding('1-1')], nextFinding: 3, reopened: [], movedHere: [], skipped: [], gaps: [] };
	const problems = (changed: Partial<Review>) => checkReview({ ...clean, ...changed }, input).join('; ');
	assert.equal(problems({ findings: [finding('1-1'), finding('1-3', 'WARNING', '1.1')] }), '');
	assert.match(problems({ findings: [finding('1-3'), finding('1-3')] }), /1-3 appears twice/);
	assert.match(problems({ findings: [finding('1-2')] }), /1-2 is not a known ID/);
	assert.match(problems({ findings: [finding('2-3')] }), /2-3 is not a known ID/);
	assert.match(problems({ findings: [finding('1-3', 'WARNING', '2.1')] }), /task 2\.1, which is not in this review/);
	assert.match(problems({ checks: [{ ...failed, finding: null, answer: null }] }), /a failed check needs a finding/);
});

const sections = parseTasks('## 1. A\n\n- [ ] 1.1 a\n\n## 2. B\n\n- [ ] 2.1 b\n- [x] 2.2 c\n');
const commit: Verdict = { verdict: 'commit', decisions: [], fixes: [], gaps: [], newTasks: [], amendments: [], documentStop: null, codeCommit: 'feat: x', storeCommit: 'Approve', question: null };
const route = (name: Decision['route'], more: Partial<Decision> = {}): Decision => ({ finding: '1-1', route: name, reason: 'r', ...more });
const gap = { finding: '1-1', title: 't', gap: 'g', reason: 'r', lookAgain: 'later' };
const fix = { finding: '1-1', task: null, action: 'a', doneWhen: 'd' };
const task = (number: string | null, place: 'change' | 'project' = 'change') => ({ finding: '1-1', place, number, action: 'a', check: 'c', needs: [] });
const problems = (changed: Partial<Verdict>, severity: Finding['severity'] | null = 'WARNING', input: Partial<DecideInput> = {}, review: Partial<Review> = {}) =>
	checkVerdict({ ...commit, ...changed }, { section: 1, tasks: ['1.1'], round: 1, review: { ...clean, findings: severity ? [finding('1-1', severity)] : [], ...review }, testResults: [], codeChanged: true, sections, documents: { design: '', task: '' }, answers: [], ...input }).join('; ');

test('each route passes with what it needs', () => {
	assert.equal(problems({}, null), '');
	assert.equal(problems({ decisions: [route('gap')], gaps: [gap] }), '');
	assert.equal(problems({ decisions: [route('task')], newTasks: [task('2.3')] }), '');
	assert.equal(problems({ decisions: [route('project')], newTasks: [task(null, 'project')] }), '');
	assert.equal(problems({ decisions: [route('move', { toTask: '2.1' })] }, 'CRITICAL'), '');
	assert.equal(problems({ decisions: [route('reject', { evidence: 'proof' })] }, 'CRITICAL'), '');
	assert.equal(problems({ verdict: 'fix', decisions: [route('fix')], fixes: [fix] }, 'CRITICAL'), '');
	assert.equal(problems({ verdict: 'stop', question: 'Which one?' }), '');
});

test('each route goes back without what it needs', () => {
	assert.match(problems({}), /each finding of the review needs exactly one decision/);
	assert.match(problems({ decisions: [route('gap')] }, null), /no other finding can have one/);
	assert.match(problems({ decisions: [route('gap')] }), /needs an entry in gaps/);
	assert.match(problems({ decisions: [route('task')] }), /newTasks with the place change/);
	assert.match(problems({ decisions: [route('project')], newTasks: [task('2.3')] }), /newTasks with the place project/);
	assert.match(problems({ decisions: [route('reject', { evidence: ' ' })] }), /the route reject needs evidence/);
	for (const toTask of ['1.1', '2.2', '9.9']) assert.match(problems({ decisions: [route('move', { toTask })] }), /toTask must be an open task of a later section/, toTask);
	assert.match(problems({ decisions: [route('move', { toTask: '2.1' })] }, 'WARNING', { section: 'final' }), /final review cannot move/);
	for (const name of ['gap', 'task', 'project'] as const) assert.match(problems({ decisions: [route(name)] }, 'CRITICAL'), new RegExp(`CRITICAL, so the route ${name} is not allowed`));
});

test('an entry needs its route, and a new task needs the next free number', () => {
	const rejected = [route('reject', { evidence: 'proof' })];
	assert.match(problems({ decisions: rejected, gaps: [gap] }), /does not have the route gap/);
	assert.match(problems({ decisions: rejected, newTasks: [task('2.3')] }), /no route that allows it/);
	assert.match(problems({ decisions: [route('project')], newTasks: [task('2.3', 'project')] }), /a project task has the number null/);
	assert.match(problems({ decisions: [route('task')], newTasks: [task('9.1')] }), /a section that exists/);
	assert.match(problems({ decisions: [route('task')], newTasks: [task('2.5')] }), /next free number in section 2 is 2\.3, not 2\.5/);
	assert.equal(problems({ decisions: [route('task')], newTasks: [task('2.3'), task('2.4')] }), '');
});

test('the verdict must match the findings and the checks', () => {
	const toFix = { decisions: [route('fix')], fixes: [fix] };
	assert.match(problems({ verdict: 'fix', ...toFix }, 'SUGGESTION'), /a SUGGESTION alone does not start a fix round/);
	assert.match(problems({ verdict: 'fix', ...toFix, fixes: [] }), /"fixes" must cover exactly/);
	assert.match(problems({ verdict: 'fix', ...toFix, fixes: [{ ...fix, task: '2.1' }] }), /a task outside this batch: 2\.1/);
	assert.match(problems({ verdict: 'fix' }, null), /the verdict fix needs a finding with the route fix/);
	assert.match(problems(toFix), /commit is not allowed while a finding has the route fix/);
	assert.match(problems({}, null, {}, { notVerified: [{ check: 'c', reason: 'r' }] }), /while a check is not verified/);
	assert.match(problems({}, null, { testResults: [failed] }), /while a check fails/);
	assert.match(problems({}, null, {}, { checks: [{ ...failed, finding: null, answer: null }] }), /while a check fails/);
	assert.match(problems({ storeCommit: ' ' }, null), /needs storeCommit/);
	assert.match(problems({ verdict: 'stop', question: ' ' }), /the verdict stop needs a question/);
});

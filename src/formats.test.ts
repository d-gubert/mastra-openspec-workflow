import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { z } from 'zod';
import examples from './fixtures/plan-examples.json' with { type: 'json' };
import { Batch, BatchRecord, Gap, NewTask, Pick, Review, Verdict, WorkOrder, WorkResult } from './schemas.js';
import { appendGaps, renderGap, renderReport, renderTask } from './templates.js';
import { expectedBatch, insertTask, nextTaskNumber, parseTasks, tickTasks } from './tasks.js';

const gap = Gap.parse({ finding: '2-2', title: 'The restart test covers one replica only', gap: 'no test runs two replicas', reason: 'the design assumes one replica', lookAgain: 'when the service needs a second replica' });
const suggestion = { id: '2-2', severity: 'SUGGESTION' as const, task: '2.2', title: gap.title, evidence: 'e', recommendation: 'r', contradicts: [] };
const task = NewTask.parse({ finding: '2-3', place: 'change', number: '2.4', action: 'Log the run ID when recovery starts a run', check: 'with a spec that reads the log line', needs: ['2.2'] });

test('2.1: each JSON example of the plan passes its schema', () => {
	assert.deepEqual(Batch.parse(examples.batch), examples.batch);
	assert.deepEqual(WorkOrder.parse(examples.workOrder), examples.workOrder);
	assert.deepEqual(WorkResult.parse(examples.workResult), examples.workResult);
	assert.deepEqual(Review.parse(examples.review), examples.review);
	assert.equal(Verdict.parse(examples.verdictFix).verdict, 'fix');
	assert.equal(Verdict.parse(examples.verdictCommit).verdict, 'commit');
});

test('2.1: a wrong value fails', () => {
	assert.throws(() => Batch.parse({ section: 2, tasks: ['two'] }));
	assert.throws(() => Batch.parse({ ...examples.batch, brief: 'text' }));
	assert.throws(() => Review.parse({ ...examples.review, notVerified: undefined }));
	assert.throws(() => Verdict.parse({ ...examples.verdictFix, verdict: 'maybe' }));
});

test('2.1: each agent schema converts to a JSON schema with an object at the top', () => {
	for (const schema of [Pick, WorkResult, Review, Verdict]) assert.equal(z.toJSONSchema(schema).type, 'object');
});

test('2.2: the templates give the two Markdown examples of the plan', () => {
	assert.equal(renderGap(gap, suggestion).trim().toLowerCase(), examples.gap.toLowerCase());
	assert.equal(renderTask(task), examples.task);
});

const records: BatchRecord[] = [
	{
		section: 2,
		tasks: ['2.1', '2.2'],
		rounds: 2,
		findings: [suggestion, { ...suggestion, id: '2-3', severity: 'WARNING', title: 'No log | line' }, { ...suggestion, id: '2-4', severity: 'WARNING', title: 'Fixed one' }],
		decisions: [
			{ finding: '2-2', route: 'gap', reason: 'one replica' },
			{ finding: '2-3', route: 'task', reason: 'needs a later task' },
			{ finding: '2-4', route: 'fix', reason: 'spec' },
		],
		newTasks: [task, { ...task, place: 'project', number: null }],
		gaps: [gap],
		amendments: [],
		differences: [],
		skipped: [],
		codeCommit: 'a1b2c3d4e5f6a7',
		note: null,
	},
];

test('2.2: the report lists each skipped warning and no fixed warning', () => {
	const report = renderReport('x', records, ['2.4']);
	const warnings = report.split('## Skipped warnings')[1]!.split('\n## ')[0]!;
	assert.match(warnings, /\| 2-3 \| 2 \| No log \\\| line \| task \| needs a later task \|/);
	assert.doesNotMatch(warnings, /2-4|2-2/);
	assert.match(report, /- \[ \] P1 Log the run ID/);
});

test('2.2: a change with gaps.md, a new task and a report passes strict validation', () => {
	const root = mkdtempSync(join(tmpdir(), 'openspec-formats-'));
	try {
		const change = join(root, 'openspec', 'changes', 'greet');
		cpSync(new URL('./fixtures/sample-change', import.meta.url).pathname, change, { recursive: true });
		mkdirSync(join(root, 'openspec', 'specs'), { recursive: true });
		writeFileSync(join(root, 'openspec', 'config.yaml'), 'schema: spec-driven\n');
		mkdirSync(join(change, 'runs'));
		const tasksFile = join(change, 'tasks.md');
		const before = readFileSync(tasksFile, 'utf8');
		const number = nextTaskNumber(parseTasks(before), 2);
		writeFileSync(tasksFile, insertTask(before, number, renderTask({ ...task, number })));
		writeFileSync(join(change, 'gaps.md'), appendGaps(null, [renderGap(gap, suggestion)])!);
		writeFileSync(join(change, 'runs', 'report.md'), renderReport('greet', records, []));
		const openspec = (...args: string[]) => execFileSync('openspec', args, { cwd: root, encoding: 'utf8' });
		assert.match(openspec('validate', 'greet', '--strict'), /is valid/);
		const seen = JSON.parse(openspec('instructions', 'apply', '--change', 'greet', '--json'));
		assert.ok(seen.tasks.some((entry: { description: string }) => entry.description.startsWith(number)));
	} finally {
		rmSync(root, { recursive: true });
	}
});

test('7.1: an approved.json of an earlier run parses with the defaults', () => {
	const { differences, findings, ...old } = records[0]!;
	const parsed = BatchRecord.parse({ ...old, findings: findings.map(({ contradicts, ...finding }) => finding) });
	assert.deepEqual(parsed.differences, []);
	assert.ok(parsed.findings.every(({ contradicts }) => contradicts.length === 0));
	assert.match(renderReport('x', [parsed], []), /## Accepted differences[\s\S]*?None\./);
});

test('7.7: the report lists each accepted difference, and "None." without one', () => {
	const section = (all: BatchRecord[]) => renderReport('x', all, []).split('## Accepted differences')[1]!.split('\n## ')[0]!;
	const difference = { id: '2-d1', text: 'Uses a | map', state: 'accepted' as const, reason: 'no document names the type', finding: null, toTask: null };
	const raised = { ...difference, id: '2-d2', state: 'raised' as const };
	const record = { ...records[0]!, differences: [difference, raised] };
	assert.match(section([record]), /\| 2-d1 \| 2 \| Uses a \\\| map \| no document names the type \|/);
	assert.doesNotMatch(section([record]), /2-d2/);
	assert.match(section(records), /None\./);
	// The newest record of a difference counts.
	assert.match(section([record, { ...record, section: 3, differences: [{ ...difference, state: 'raised' }] }]), /None\./);
});

test('tasks.md: the parser picks sections in order, ticks tasks and inserts a task', () => {
	const markdown = '# T\n\n## 1. A\n\n- [ ] 1.1 a\n- [ ] 1.2 b\n\n## 2. B\n\n- [x] 2.1 c\n\n## 3. C\n\n- [x] 3.1 d\n- [ ] 3.2 e\n  more\n\n## Notes\n\n- no task\n';
	assert.deepEqual(expectedBatch(parseTasks(markdown)), { section: 1, tasks: ['1.1', '1.2'] });
	const ticked = tickTasks(markdown, ['1.1', '1.2']);
	assert.deepEqual(expectedBatch(parseTasks(ticked)), { section: 3, tasks: ['3.2'] });
	assert.equal(expectedBatch(parseTasks(tickTasks(ticked, ['3.2']))), null);
	assert.match(insertTask(markdown, '3.3', '- [ ] 3.3 f'), /3\.2 e\n  more\n- \[ \] 3\.3 f\n/);
	assert.throws(() => parseTasks('## 1. A\n- [ ] no number\n'));
});

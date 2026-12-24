import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, afterEach } from 'node:test';
import { makeSample, type Sample, useSample } from './sample.js';
import type { DecideInput, ReviewInput } from '../roles.js';
import type { Finding, Review, Verdict, WorkOrder, WorkResult } from '../schemas.js';
import { expectedBatch } from '../tasks.js';

// The loop with scripted agents: no model runs. The database is a throwaway one.
process.env.OPENSPEC_WORKFLOW_DATA = mkdtempSync(join(tmpdir(), 'openspec-data-'));
export const { agents } = await import('../workflow.js');
export const { answerRun, startRun } = await import('../run.js');

const samples: Sample[] = [];
export const calls: string[] = [];
afterEach(() => {
	calls.length = 0;
	// A background process of git or openspec can still write for a moment, so the removal tries again.
	for (const sample of samples.splice(0)) rmSync(sample.root, { recursive: true, maxRetries: 10, retryDelay: 100 });
});
after(() => rmSync(process.env.OPENSPEC_WORKFLOW_DATA!, { recursive: true }));

export const finding = (id: string, severity: Finding['severity'], title = `Problem ${id}`): Finding => ({ id, severity, task: null, title, evidence: 'e', recommendation: 'r', contradicts: [] });
const clean: Review = { findings: [], notVerified: [], checks: [], differences: [] };

type Script = {
	code?: (order: WorkOrder, sample: Sample, answer: string | null) => Partial<WorkResult> | void | Promise<void>;
	review?: (input: ReviewInput, sample: Sample) => Partial<Review>;
	decide?: (input: DecideInput, answer: string | null) => Partial<Verdict> | void;
};

export function setup(script: Script, files: Record<string, string> = {}) {
	const sample = makeSample({ 'check.mjs': "import { existsSync } from 'node:fs';\nif (existsSync('broken')) { console.log('BROKEN FILE'); process.exit(3); }\n", ...files });
	samples.push(sample);
	useSample(sample);
	const sessions = new Set<string>();
	agents.pickBatch = async (turn, sections) => (sessions.add(turn.sessionId), calls.push('pick'), { ...expectedBatch(sections)!, gaps: [] });
	agents.implement = async (turn, order, answer) => {
		sessions.add(turn.sessionId);
		calls.push(`implement ${order.tasks[0]} r${order.round}${order.fixes.length ? ` [${order.fixes.map((fix) => fix.finding)}]` : ''}`);
		if (!script.code) writeFileSync(join(sample.codePath, `task-${order.tasks[0]}-${order.round}.txt`), order.fixes.map((fix) => fix.finding).join());
		const result = (await script.code?.(order, sample, answer)) ?? {};
		return { status: 'done', tasksDone: order.tasks, files: [], checks: [], deviations: [], question: null, ...result };
	};
	agents.review = async (turn, input) => (sessions.add(turn.sessionId), calls.push(`review ${input.section} r${input.round}`), { ...clean, ...script.review?.(input, sample) });
	agents.decide = async (turn, input, answer) => {
		sessions.add(turn.sessionId);
		const own = script.decide?.(input, answer);
		const verdict = { verdict: 'commit' as const, decisions: [], fixes: [], gaps: [], newTasks: [], amendments: [], documentStop: null, codeCommit: input.codeChanged ? `feat: section ${input.section}` : null, storeCommit: `Approve ${input.section}`, question: null, ...own };
		calls.push(`decide ${verdict.verdict}`);
		return verdict;
	};
	const settings = { change: sample.change, store: sample.store, repoPath: sample.repoPath, testCommands: ['node check.mjs'] };
	return { sample, settings, sessions, subjects: (folder: string) => sample.git(folder, 'log', '--format=%s').trim().split('\n').reverse().slice(1) };
}
export const fixOne = (id: string): Partial<Verdict> => ({ verdict: 'fix', decisions: [{ finding: id, route: 'fix', reason: 'x' }], fixes: [{ finding: id, task: null, action: 'a', doneWhen: 'd' }] });

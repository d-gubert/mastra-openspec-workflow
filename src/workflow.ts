import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { promisify } from 'node:util';
import { createStep, createWorkflow } from '@mastra/core/workflows';
import { z } from 'zod';
import { cleanEnv, sessionTmp } from './env.js';
import * as roles from './roles.js';
import { changedFiles, git, hash, readDocuments, runCommand, workingTree } from './repo.js';
import { addAnswers, answeredBatches, approvedBatches, firstBaseCommit, newBatchFolder, newestDifferences, readAnswers, save, skippedChecks } from './runs.js';
import { Amendment, AnswerRecord, type BatchRecord, Check, CheckDecision, Decision, Difference, Finding, Fix, Gap, NewTask, QuestionKind, Review, Verdict } from './schemas.js';
import { insertTask, parseTasks, tickTasks } from './tasks.js';
import { branchOf, findWorktree, lockWorktree, prepareWorktree, unlockWorktree } from './worktree.js';
import { appendCorrections, appendGaps, parseGaps, renderGap, renderReport, renderTask } from './templates.js';

/** The tests replace these functions to run the loop without a model. */
export const agents = { pickBatch: roles.pickBatch, implement: roles.implement, review: roles.review, decide: roles.decide };

export const Settings = z.strictObject({
	change: z.string().min(1),
	store: z.string().min(1).describe('ID of the OpenSpec store'),
	repoPath: z.string().min(1).describe('absolute path of a git repository; the workflow works in a worktree of it'),
	branch: z.string().min(1).optional().describe('branch of the worktree; the default is openspec/<change>'),
	base: z.string().min(1).optional().describe('start of a new branch; the default is the default branch of origin, or else HEAD'),
	worktreePath: z.string().min(1).optional().describe('absolute path of a new worktree; the default is <repository>-worktrees/<change> beside the repository'),
	setupCommands: z.array(z.string().min(1)).optional().describe('shell commands that install the dependencies in the worktree; the default comes from the lockfile'),
	testCommands: z.array(z.string().min(1)).min(1).describe('shell commands that run in the worktree; the exit code decides'),
	checkpoints: z.array(z.number().int()).default([]).describe('sections after which the run waits for your answer'),
	maxRounds: z.number().int().positive().default(3),
	maxBatches: z.number().int().positive().default(30),
	testTimeoutMinutes: z.number().positive().default(30),
	agentTimeoutMinutes: z.number().positive().default(40),
});
export type Settings = z.input<typeof Settings>;

const Phase = z.enum(['pick', 'implement', 'test', 'review', 'decide', 'commit', 'finished']);
type Phase = z.infer<typeof Phase>;

const BatchState = z.object({
	section: z.union([z.number(), z.literal('final')]),
	tasks: z.array(z.string()),
	folder: z.string(),
	baseCommit: z.string(),
	documentsHash: z.string(),
	sessions: z.object({ arbiter: z.string(), implementer: z.string(), reviewer: z.string() }),
	/** The number of implementer turns. The final review starts at 0. */
	round: z.number(),
	roundLimit: z.number(),
	fixes: z.array(Fix),
	/** The findings that the implementer already had to fix. A second time stops the run. */
	ordered: z.array(z.string()),
	testResults: z.array(Check),
	testedTree: z.string().nullable(),
	/** The differences that the implementer reported, and the deferred ones that this batch decides. */
	differences: z.array(Difference).default([]),
	nextDifference: z.number().default(1),
	review: Review.nullable(),
	verdict: Verdict.nullable(),
	/** All findings and the last decision on each one. */
	findings: z.array(Finding),
	decisions: z.array(Decision),
	gaps: z.array(Gap),
	/** The full text of each documented gap that the agents of this batch get. */
	gapContext: z.array(z.string()).default([]),
	newTasks: z.array(NewTask),
	amendments: z.array(Amendment).default([]),
	/** The findings that lost their `amend` decision and that no review has checked since. */
	reopened: z.array(z.string()).default([]),
	nextFinding: z.number(),
	codeCommit: z.string().nullable(),
	note: z.string().nullable(),
});
type BatchState = z.infer<typeof BatchState>;

export const RunState = z.object({
	/** `codePath` is the worktree that all agents share. */
	settings: Settings.extend({ codePath: z.string() }),
	/** Holds the lock of the worktree while the run works. */
	owner: z.string(),
	changeDir: z.string(),
	storeRoot: z.string(),
	phase: Phase,
	batchCount: z.number(),
	batch: BatchState.nullable(),
	/**
	 * `newRounds`: the run stopped at a limit, so the answer opens new rounds and forgives a finding that came back.
	 * `kind` and `folder`: what the run asks, and the folder that keeps the answer.
	 * `documents`: the hash of each document when the run stopped, or null if they could not be read.
	 * `unsaved`: the answers that are not in `answers.json` yet, in their order.
	 * `invalid`: the start of `text` that says why the documents did not let the last answer continue the run.
	 * `document` and `findings`: the wrong document of a question of the kind `document`.
	 * `check`: the unverified check of a question of the kind `not-verified`. `more`: the checks that the run asks about next.
	 */
	question: z
		.object({
			text: z.string(),
			next: Phase,
			newRounds: z.boolean(),
			kind: QuestionKind,
			folder: z.string(),
			documents: z.record(z.string(), z.string()).nullable(),
			invalid: z.string().optional(),
			unsaved: z.array(AnswerRecord.omit({ id: true })).optional(),
			check: z.string().optional(),
			document: AnswerRecord.shape.document.optional(),
			findings: z.array(z.string()).optional(),
			more: Review.shape.notVerified.optional(),
		})
		.nullable(),
	answer: z.string().nullable(),
});
export type RunState = z.infer<typeof RunState>;

const log = (text: string) => console.log(`${new Date().toISOString().slice(11, 19)} ${text}`);
/** Without a batch, the answer goes to `runs/answers.json`. */
const stop = (state: RunState, text: string, next: Phase, newRounds = false, kind: QuestionKind = 'problem', folder = state.batch?.folder ?? 'runs'): RunState => ({
	...state,
	question: { text, next, newRounds, kind, folder, documents: null },
	answer: null,
});
/** One question for each check, so that each one gets its own decision. */
function askCheck(state: RunState, [first, ...more]: Review['notVerified']): RunState {
	const text = `The reviewer could not verify this check, after two tries:\n- ${first!.check}: ${first!.reason}\nGive one decision with --decision. Your text is the reason, and it can be empty.\n- waive: skip the check.\n- gap: skip the check and document a gap.\n- project: skip the check and add a project task.\n- run: the reviewer tries the check again. Remove the cause first.`;
	const next = stop(state, text, 'review', false, 'not-verified');
	return { ...next, question: { ...next.question!, check: first!.check, more } };
}
const turn = (state: RunState, role: keyof BatchState['sessions']): Parameters<typeof roles.pickBatch>[0] => ({
	...state.settings,
	changeDir: state.changeDir,
	sessionId: state.batch!.sessions[role],
});
const title = ({ section, tasks }: Pick<BatchState, 'section' | 'tasks'>) => (section === 'final' ? 'final review' : `section ${section} (${tasks.join(', ')})`);

const execute = promisify(execFile);
async function openspec(args: string[]): Promise<string> {
	try {
		return (await execute('openspec', args, { env: cleanEnv(), maxBuffer: 64 * 1024 * 1024 })).stdout;
	} catch (error) {
		const { stdout, stderr } = error as { stdout?: string; stderr?: string };
		throw new Error(`openspec ${args[0]} failed: ${[stderr, stdout].filter(Boolean).join('\n') || String(error)}`);
	}
}

const validate = (change: string, store: string) => openspec(['validate', change, '--strict', '--store', store]);
const hashEach = (documents: Record<string, string>) => Object.fromEntries(Object.entries(documents).map(([name, content]) => [name, hash({ [name]: content })]));

async function progress(changeDir: string) {
	const sections = parseTasks(await readFile(join(changeDir, 'tasks.md'), 'utf8'));
	const open = sections.some(({ tasks }) => tasks.some(({ done }) => !done));
	const records = await approvedBatches(changeDir);
	return { sections, open, records, finished: !open && records.at(-1)?.section === 'final' };
}

async function openWorktree(settings: z.infer<typeof Settings>, changeDir: string, owner: string): Promise<string> {
	const { records } = await progress(changeDir);
	return prepareWorktree(settings, records.findLast(({ codeCommit }) => codeCommit)?.codeCommit ?? null, owner);
}

/** A separate step, so that an invalid or unknown change ends the run before it creates anything. */
const validateStep = createStep({
	id: 'validate',
	inputSchema: Settings,
	outputSchema: Settings,
	execute: async ({ inputData }) => {
		await validate(inputData.change, inputData.store);
		return inputData;
	},
});

const prepare = createStep({
	id: 'prepare',
	inputSchema: Settings,
	outputSchema: RunState,
	execute: async ({ inputData }): Promise<RunState> => {
		const settings = Settings.parse(inputData);
		const status = JSON.parse(await openspec(['status', '--change', settings.change, '--store', settings.store, '--json']));
		const changeDir = await realpath(status.changeRoot);
		const storeRoot = await git(changeDir, ['rev-parse', '--show-toplevel']);

		// Each commit must hold only the work of its batch, so the change must be clean at the start.
		if (await git(changeDir, ['status', '--porcelain', '--', '.', ':(exclude)runs'])) throw new Error(`The change has uncommitted work: ${changeDir}. Commit it first.`);
		// A finished change needs no worktree, and you can already have removed it.
		const owner = randomUUID();
		const codePath = (await progress(changeDir)).finished ? '' : await openWorktree(settings, changeDir, owner);
		return { settings: { ...settings, codePath }, owner, changeDir, storeRoot, phase: 'pick', batchCount: 0, batch: null, question: null, answer: null };
	},
});

/** A step that works only in its phase. An error becomes a question, so the work of the batch is not lost. */
function phaseStep(phase: Phase, work: (state: RunState) => Promise<RunState>) {
	return createStep({
		id: phase,
		inputSchema: RunState,
		outputSchema: RunState,
		execute: async ({ inputData: state }): Promise<RunState> => {
			if (state.phase !== phase || state.question) return state;
			// Each stop of the run comes from a phase step, so this is where a question gets the state of the documents.
			const stamp = async (next: RunState): Promise<RunState> =>
				next.question ? { ...next, question: { ...next.question, documents: await readDocuments(next.changeDir).then(hashEach, () => null) } } : next;
			try {
				return await stamp(await work(state));
			} catch (error) {
				const text = error instanceof Error ? error.message : String(error);
				log(`${phase}: ${text}`);
				// An answer that the failed step did not use stays for the next try.
				return stamp({ ...stop(state, `The step "${phase}" failed: ${text}\nRemove the cause. Your answer starts the step again.`, phase), answer: state.answer });
			}
		},
	});
}

const pick = phaseStep('pick', async (state) => {
	const { changeDir } = state;
	const { sections, open, records, finished } = await progress(changeDir);
	if (finished) {
		log('all sections and the final review are approved');
		return { ...state, phase: 'finished', batch: null };
	}
	if (state.batchCount >= state.settings.maxBatches) throw new Error(`This run reached the limit of ${state.settings.maxBatches} batches`);

	// After a checkpoint, the worktree can be in another place, or you can have changed files in it.
	const settings = { ...state.settings, codePath: await openWorktree(state.settings, changeDir, state.owner) };

	// One section is one loop with three new agents.
	const sessions = { arbiter: randomUUID(), implementer: randomUUID(), reviewer: randomUUID() };
	// From gaps.md and not from the records, so your edits of the file count.
	const gapsFile = join(changeDir, 'gaps.md');
	const known = parseGaps(existsSync(gapsFile) ? await readFile(gapsFile, 'utf8') : '');
	const picked = open
		? await agents.pickBatch({ ...settings, changeDir, sessionId: sessions.arbiter }, sections, known)
		: { section: 'final' as const, tasks: sections.flatMap(({ tasks }) => tasks.map(({ number }) => number)), gaps: [] };
	// The final review has no pick, so it gets every gap.
	const gapContext = known.filter(({ id }) => !open || picked.gaps.some(({ finding }) => finding === id)).map(({ text }) => text);
	const used = records.flatMap(({ findings }) => findings.map(({ id }) => id.split('-'))).filter(([prefix]) => prefix === String(picked.section)).map(([, number]) => Number(number));
	const reported = newestDifferences(records);
	const usedDifferences = reported.filter(({ id }) => id.startsWith(`${picked.section}-d`)).map(({ id }) => Number(id.split('-d')[1]));
	// The batch of the linked task decides on a deferred difference. The final review gets all that are left.
	const deferred = reported
		.filter(({ state: status, toTask }) => status === 'deferred' && (!open || picked.tasks.includes(toTask ?? '')))
		.map(({ id, text, reason }) => ({ id, text, state: null, reason, finding: null, toTask: null }));
	const batch: BatchState = {
		section: picked.section,
		tasks: picked.tasks,
		folder: await newBatchFolder(changeDir, picked.section),
		baseCommit: await git(settings.codePath, ['rev-parse', 'HEAD']),
		documentsHash: hash(await readDocuments(changeDir)),
		sessions,
		round: open ? 1 : 0,
		roundLimit: settings.maxRounds,
		fixes: [],
		ordered: [],
		testResults: [],
		testedTree: null,
		differences: deferred,
		nextDifference: Math.max(0, ...usedDifferences) + 1,
		review: null,
		verdict: null,
		findings: [],
		decisions: [],
		gaps: [],
		gapContext,
		newTasks: [],
		amendments: [],
		reopened: [],
		nextFinding: Math.max(0, ...used) + 1,
		codeCommit: null,
		note: null,
	};
	log(`pick: ${title(batch)}`);
	await save(changeDir, batch.folder, 'batch.json', { ...picked, baseCommit: batch.baseCommit, sessions });
	return { ...state, settings, batch, batchCount: state.batchCount + 1, phase: open ? 'implement' : 'test' };
});

/** The agents write nothing in the store. The apply skill ticks checkboxes, so that one edit is undone and not an error. */
async function restoreDocuments(state: RunState, before: Record<string, string>): Promise<string[]> {
	const after = await readDocuments(state.changeDir);
	const changed = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter((name) => before[name] !== after[name]);
	const unticked = (markdown = '') => markdown.replace(/^(\s*[-*] )\[[xX]\]/gm, '$1[ ]');
	if (changed.includes('tasks.md') && after['tasks.md'] !== undefined && unticked(after['tasks.md']) === unticked(before['tasks.md'])) {
		await writeFile(join(state.changeDir, 'tasks.md'), before['tasks.md']!);
		return changed.filter((name) => name !== 'tasks.md');
	}
	return changed;
}

const implement = phaseStep('implement', async (state) => {
	const { settings, changeDir } = state;
	const batch = state.batch!;
	const { change, store, codePath } = settings;
	const order = { change, store, codePath, tasks: batch.tasks, round: batch.round, fixes: batch.fixes, gaps: batch.gapContext, baseCommit: batch.baseCommit };
	log(`implement: ${title(batch)}, round ${batch.round}`);
	const before = await readDocuments(changeDir);
	const result = await agents.implement(turn(state, 'implementer'), order, state.answer);
	await save(changeDir, batch.folder, `round-${batch.round}-work.json`, { order, answer: state.answer, result });
	const next: RunState = { ...state, answer: null, batch: withDifferences(batch, result.deviations) };

	const documents = await restoreDocuments(state, before);
	if (documents.length > 0) return stop(next, `The implementer changed documents of the change: ${documents.join(', ')}. Restore them in ${changeDir}, then answer.`, 'implement');
	if ((await git(codePath, ['rev-parse', 'HEAD'])) !== batch.baseCommit) return stop(next, `The implementer moved HEAD in ${codePath}. Undo that with "git reset --soft ${batch.baseCommit}", then answer.`, 'implement');
	if (result.status === 'paused') return stop(next, `The implementer asks: ${result.question}`, 'implement');
	const missing = batch.tasks.filter((task) => !result.tasksDone.includes(task));
	if (batch.round === 1 && batch.section !== 'final' && missing.length > 0) return stop(next, `The implementer did not finish ${missing.join(', ')} and gave no question. Tell it how to continue.`, 'implement');
	return { ...next, phase: 'test' };
});

const isOwn = (batch: Pick<BatchState, 'section'>, id: string) => id.startsWith(`${batch.section}-d`);

/** Gives each new difference of the implementer the next ID of the batch. */
function withDifferences(batch: BatchState, texts: string[]): BatchState {
	const known = new Set(batch.differences.filter(({ id }) => isOwn(batch, id)).map(({ text }) => text));
	const added = [...new Set(texts)]
		.filter((text) => !known.has(text))
		.map((text, index) => ({ id: `${batch.section}-d${batch.nextDifference + index}`, text, state: null, reason: null, finding: null, toTask: null }));
	return { ...batch, differences: [...batch.differences, ...added], nextDifference: batch.nextDifference + added.length };
}

const test = phaseStep('test', async (state) => {
	const { settings, changeDir } = state;
	const batch = state.batch!;
	const results = [];
	for (const command of settings.testCommands) {
		log(`test: ${command}`);
		const result = await runCommand(command, settings.codePath, settings.testTimeoutMinutes);
		results.push(result);
		if (result.exitCode !== 0) break;
	}
	await save(changeDir, batch.folder, `round-${batch.round}-tests.json`, results);
	const testResults = results.map(({ command, exitCode }) => ({ task: null, command, result: exitCode === 0 ? ('pass' as const) : ('fail' as const) }));
	const failed = results.find(({ exitCode }) => exitCode !== 0);
	const next = { ...state, answer: null, batch: { ...batch, testResults, testedTree: await workingTree(settings.codePath) } };
	if (!failed) return { ...next, phase: 'review' };

	// A failed run goes back without a review, and it uses one round.
	log(`test: failed with exit code ${failed.exitCode}`);
	const action = `The workflow ran \`${failed.command}\`. It failed with exit code ${failed.exitCode}. Find the cause and fix it. Do not weaken or remove a test to make it pass. The end of the output:\n${failed.output}`;
	const fix = { finding: 'test-run', task: null, action, doneWhen: `\`${failed.command}\` exits with 0` };
	// Fixes that no review has checked yet stay in the order.
	const open = batch.fixes.filter(({ finding }) => finding !== 'test-run');
	const back = { ...next.batch, fixes: [...open, fix], round: batch.round + 1 };
	if (batch.round >= batch.roundLimit) {
		return stop({ ...next, batch: back }, `The tests still fail after round ${batch.round}: \`${failed.command}\` exits with ${failed.exitCode}. Your answer goes to the implementer, and it gets ${settings.maxRounds} new rounds.\n${failed.output.slice(-2000)}`, 'implement', true);
	}
	return { ...next, batch: back, phase: 'implement' };
});

const reviewStep = phaseStep('review', async (state) => {
	const { settings, changeDir } = state;
	const batch = state.batch!;
	log(`review: ${title(batch)}, round ${batch.round}`);
	const records = await approvedBatches(changeDir);
	const describe = (finding: Finding | undefined, decision: Decision) => `${decision.finding}: ${finding?.title ?? ''} ${finding?.recommendation ?? ''}`;
	const input: roles.ReviewInput = {
		section: batch.section,
		tasks: batch.tasks,
		round: batch.round,
		// The final review covers all batches, so it gets the files of all of them.
		files: await changedFiles(settings.codePath, batch.section === 'final' ? await firstBaseCommit(changeDir) : batch.baseCommit),
		testResults: batch.testResults,
		differences: batch.differences
			.filter(({ state: status }) => status === null)
			.map(({ id, text, reason }) => ({ id, text, deferredBefore: !isOwn(batch, id), reason })),
		answers: await readAnswers(changeDir, batch.folder),
		accepted: [...records.filter(({ section }) => batch.section === 'final' || section === batch.section), batch].flatMap((source) =>
			source.decisions.filter(({ route }) => !['fix', 'move'].includes(route)).flatMap((decision) => {
				const finding = source.findings.find(({ id }) => id === decision.finding);
				return finding ? [{ finding, decision, ofBatch: source === batch }] : [];
			}),
		),
		fixes: batch.fixes.filter(({ finding }) => batch.review || finding !== 'test-run'),
		previous: batch.review?.findings ?? [],
		nextFinding: batch.nextFinding,
		reopened: batch.findings.filter(({ id }) => batch.reopened.includes(id)),
		gaps: batch.gapContext,
		skipped:
			batch.section === 'final'
				? skippedChecks(await answeredBatches(changeDir)).map(({ record, check, finding, decision, reason }) => ({ section: record.section, check, finding, decision, reason }))
				: [],
		movedHere: records.flatMap(({ findings, decisions }) =>
			decisions
				.filter(({ route, toTask }) => route === 'move' && (batch.section === 'final' || batch.tasks.includes(toTask ?? '')))
				.map((decision) => describe(findings.find(({ id }) => id === decision.finding), decision)),
		),
	};
	const result = await agents.review(turn(state, 'reviewer'), input, state.answer);
	await save(changeDir, batch.folder, `round-${batch.round}-review.json`, result);
	const found = new Map([...batch.findings, ...result.findings].map((finding) => [finding.id, finding]));
	const next: RunState = {
		...state,
		answer: null,
		batch: { ...batch, review: result, findings: [...found.values()], nextFinding: Math.max(batch.nextFinding, ...result.findings.map(({ id }) => Number(id.split('-')[1]) + 1)) },
	};
	if ((await workingTree(settings.codePath)) !== batch.testedTree || (await git(settings.codePath, ['rev-parse', 'HEAD'])) !== batch.baseCommit) {
		return stop(next, `The worktree changed during the review: ${settings.codePath}. Look at the difference. After your answer, the tests and the review run again.`, 'test');
	}
	if (hash(await readDocuments(changeDir)) !== batch.documentsHash) return stop(next, `The documents of the change changed during the review: ${changeDir}. Restore them, then answer. The review runs again.`, 'review');
	if (result.notVerified.length > 0) return askCheck(next, result.notVerified);
	// Only a review that goes on to the arbiter sets the states.
	const differences = batch.differences.map((difference) => {
		const given = result.differences.find(({ id }) => id === difference.id);
		return given ? { ...difference, state: given.state, reason: given.reason, finding: given.finding } : difference;
	});
	return { ...next, batch: { ...next.batch!, differences, reopened: [] }, phase: 'decide' };
});

const decideStep = phaseStep('decide', async (state) => {
	const { settings, changeDir } = state;
	const batch = state.batch!;
	const tasksMarkdown = await readFile(join(changeDir, 'tasks.md'), 'utf8');
	const sections = parseTasks(tasksMarkdown);
	const designFile = join(changeDir, 'design.md');
	const documents = { design: existsSync(designFile) ? await readFile(designFile, 'utf8') : '', task: tasksMarkdown };
	// The tested tree, not the worktree: the commit step refuses a worktree that is not the tested one.
	const codeChanged = batch.testedTree !== (await git(settings.codePath, ['rev-parse', 'HEAD^{tree}']));
	const verdict = await agents.decide(turn(state, 'arbiter'), { section: batch.section, tasks: batch.tasks, round: batch.round, review: batch.review!, testResults: batch.testResults, codeChanged, sections, documents, answers: await readAnswers(changeDir, batch.folder) }, state.answer);
	await save(changeDir, batch.folder, `round-${batch.round}-verdict.json`, { answer: state.answer, verdict });
	log(`decide: ${verdict.verdict}${verdict.decisions.map(({ finding, route }) => ` ${finding}=${route}`).join('')}`);

	const next: RunState = { ...state, answer: null };
	if (verdict.verdict === 'stop') {
		const wrong = verdict.documentStop;
		if (!wrong) return stop(next, `The arbiter asks: ${verdict.question}`, 'decide', true);
		const found = describeFindings(batch, wrong.findings);
		const stopped = stop(next, `The ${wrong.document} is wrong: ${found}\nThe arbiter asks: ${verdict.question}\nOnly you can change the ${wrong.document}, in ${changeDir}. After a change, the review runs again.`, 'decide', true, 'document');
		return { ...stopped, question: { ...stopped.question!, document: wrong.document, findings: wrong.findings } };
	}

	const again = verdict.fixes.filter(({ finding }) => batch.ordered.includes(finding));
	if (again.length > 0) return stop(next, `A finding came back after a fix: ${describeFixes(batch, again)}\nYour answer goes to the arbiter, which gives a new verdict.`, 'decide', true);
	if (verdict.verdict === 'fix' && batch.round >= batch.roundLimit) return stop(next, `Round ${batch.round} still has a finding to fix: ${describeFixes(batch, verdict.fixes)}\nYour answer goes to the arbiter, which gives a new verdict.`, 'decide', true);

	const ids = new Set(verdict.decisions.map(({ finding }) => finding));
	const merged: BatchState = {
		...batch,
		verdict,
		decisions: [...batch.decisions.filter(({ finding }) => !ids.has(finding)), ...verdict.decisions],
		gaps: [...batch.gaps.filter(({ finding }) => !ids.has(finding)), ...verdict.gaps],
		newTasks: [...batch.newTasks.filter(({ finding }) => !ids.has(finding)), ...verdict.newTasks],
		amendments: [...batch.amendments.filter(({ finding }) => !ids.has(finding)), ...verdict.amendments],
		differences: decideDeferrals(batch.differences, verdict.decisions),
	};
	if (verdict.verdict === 'commit') return { ...next, batch: merged, phase: 'commit' };
	return { ...next, batch: { ...merged, fixes: verdict.fixes, ordered: [...batch.ordered, ...verdict.fixes.map(({ finding }) => finding)], round: batch.round + 1 }, phase: 'implement' };
});

/** The route `move` accepts a deferral. With any other route, the finding is a normal one, so the difference is raised. */
function decideDeferrals(differences: Difference[], decisions: Decision[]): Difference[] {
	return differences.map((difference) => {
		const decision = difference.state === 'deferred' ? decisions.find(({ finding }) => finding === difference.finding) : undefined;
		if (!decision) return difference;
		return decision.route === 'move' ? { ...difference, toTask: decision.toTask ?? null } : { ...difference, state: 'raised', toTask: null };
	});
}

/** A correction of a statement that you changed is out of date. Its finding loses all its amendments and its decision. */
function dropStaleAmendments(batch: BatchState, documents: Record<string, string>): BatchState {
	const current = { design: documents['design.md'] ?? '', task: documents['tasks.md'] ?? '' };
	const stale = new Set(batch.amendments.filter((amendment) => !roles.quotes(amendment, current)).map(({ finding }) => finding));
	if (stale.size === 0) return batch;
	return {
		...batch,
		amendments: batch.amendments.filter(({ finding }) => !stale.has(finding)),
		decisions: batch.decisions.filter(({ finding }) => !stale.has(finding)),
		reopened: [...new Set([...batch.reopened, ...stale])],
	};
}

function describeFindings(batch: BatchState, ids: string[]): string {
	return ids.map((finding) => `${finding} ${batch.findings.find(({ id }) => id === finding)?.title ?? ''}`).join('; ');
}

const describeFixes = (batch: BatchState, fixes: Fix[]) => describeFindings(batch, fixes.map(({ finding }) => finding));

const commitStep = phaseStep('commit', async (state) => {
	const { settings, changeDir, storeRoot } = state;
	const { codePath, change, store } = settings;
	let batch = state.batch!;
	const verdict = batch.verdict!;
	if (!batch.codeCommit) {
		if ((await workingTree(codePath)) !== batch.testedTree) return stop(state, `The worktree is not the one that passed the tests and the review: ${codePath}. After your answer, both run again.`, 'test');
		if (hash(await readDocuments(changeDir)) !== batch.documentsHash) return stop(state, `The documents of the change are not the reviewed ones: ${changeDir}. After your answer, the review runs again.`, 'review');
	}

	const tasksFile = join(changeDir, 'tasks.md');
	const gapsFile = join(changeDir, 'gaps.md');
	const reportFile = join(changeDir, 'runs', 'report.md');
	const recordFile = join(changeDir, batch.folder, 'approved.json');
	const designFile = join(changeDir, 'design.md');
	const read = (file: string) => (existsSync(file) ? readFile(file, 'utf8') : null);
	const originals = await Promise.all([tasksFile, gapsFile, reportFile, recordFile, designFile].map(async (file) => [file, await read(file)] as const));
	try {
		const { tasksMarkdown, newTasks } = renumber(tickTasks(originals[0]![1]!, batch.tasks), batch.newTasks);
		await writeFile(tasksFile, tasksMarkdown);
		const gaps = appendGaps(originals[1]![1], batch.gaps.map((gap) => renderGap(gap, batch.findings.find(({ id }) => id === gap.finding)!)));
		if (gaps) await writeFile(gapsFile, gaps);
		const design = appendCorrections(originals[4]![1], batch.amendments);
		if (design !== originals[4]![1]) await writeFile(designFile, design!);
		await validate(change, store);

		if (!batch.codeCommit && (await git(codePath, ['status', '--porcelain']))) {
			await git(codePath, ['add', '-A']);
			await git(codePath, ['commit', '-m', verdict.codeCommit!]);
			const codeCommit = await git(codePath, ['rev-parse', 'HEAD']);
			const same = (await git(codePath, ['rev-parse', 'HEAD^{tree}'])) === batch.testedTree;
			batch = { ...batch, codeCommit, note: same ? null : 'A commit hook changed files after the tests and the review.' };
		}

		const { section, tasks, round: rounds, findings, decisions, amendments, differences, codeCommit, note } = batch;
		const skipped = batch.review!.checks.filter(({ result }) => result === 'skipped');
		const record: BatchRecord = { section, tasks, rounds, findings, decisions, newTasks, gaps: batch.gaps, amendments, differences, skipped, codeCommit, note };
		await save(changeDir, batch.folder, 'approved.json', record);
		const open = parseTasks(tasksMarkdown).flatMap((entry) => entry.tasks.filter(({ done }) => !done).map(({ number }) => number));
		await writeFile(reportFile, renderReport(change, await answeredBatches(changeDir), open));

		// Only the folder of this change: the store can hold other uncommitted work.
		const folder = relative(storeRoot, changeDir);
		await git(storeRoot, ['add', '--', folder]);
		await git(storeRoot, ['commit', '-m', verdict.storeCommit!, '--', folder]);
		log(`commit: ${title(batch)}, code ${codeCommit?.slice(0, 10) ?? 'unchanged'}, store ${(await git(storeRoot, ['rev-parse', 'HEAD'])).slice(0, 10)}`);
	} catch (error) {
		for (const [file, content] of originals) await (content === null ? rm(file, { force: true }) : writeFile(file, content));
		const text = error instanceof Error ? error.message : String(error);
		return stop({ ...state, batch }, `The commit of ${title(batch)} failed: ${text}\nRemove the cause. Your answer starts the commit again.`, 'commit');
	}

	// The sessions of the batch are over. A folder that stays does no harm, so a failure does not stop the run.
	for (const sessionId of [batch.sessions.implementer, batch.sessions.reviewer]) {
		await rm(sessionTmp(sessionId), { recursive: true, force: true }).catch((error: Error) => log(`commit: the temporary folder stays: ${error.message}`));
	}

	const next: RunState = { ...state, batch: null, phase: 'pick', answer: null };
	const { section } = batch;
	if (section !== 'final' && settings.checkpoints.includes(section)) return stop(next, `Checkpoint: section ${section} is approved and committed. Look at the result. Your answer starts the next section.`, 'pick', false, 'checkpoint', batch.folder);
	return next;
});

/** Two rounds can both ask for the same free number, so the numbers are given again at the commit. */
function renumber(markdown: string, tasks: NewTask[]): { tasksMarkdown: string; newTasks: NewTask[] } {
	const newTasks: NewTask[] = [];
	for (const task of tasks) {
		if (task.place === 'project') {
			newTasks.push(task);
			continue;
		}
		const section = task.number!.split('.')[0]!;
		const used = parseTasks(markdown).find(({ number }) => String(number) === section)!.tasks.map(({ number }) => Number(number.split('.')[1]));
		const numbered = { ...task, number: `${section}.${Math.max(...used) + 1}` };
		markdown = insertTask(markdown, numbered.number, renderTask(numbered));
		newTasks.push(numbered);
	}
	return { tasksMarkdown: markdown, newTasks };
}

/** The only step that waits. It has no other effect, so a resumed run repeats nothing. */
const askUser = createStep({
	id: 'ask-user',
	inputSchema: RunState,
	outputSchema: RunState,
	/** The text can be empty only with the decision on an unverified check. */
	resumeSchema: z.object({ answer: z.string(), decision: CheckDecision.optional() }),
	suspendSchema: z.object({ question: z.string() }),
	execute: async ({ inputData: state, resumeData, suspend }) => {
		if (!state.question) return state;
		const { codePath } = state.settings;
		if (!resumeData) {
			await unlockWorktree(codePath, state.owner);
			return suspend({ question: state.question.text });
		}
		// The problem with the documents at an earlier answer is out of date.
		const { invalid, ...question } = state.question;
		if (invalid) question.text = question.text.replace(invalid, '');
		const { newRounds } = question;
		let { next } = question;
		let { batch } = state;
		// You can edit the documents while the run waits. No agent starts with an invalid or unreadable change.
		const refuse = (problem: string) => ({ ...state, question: { ...question, text: problem + question.text, invalid: problem } });
		const documents = await readDocuments(state.changeDir).catch((error: Error) => error);
		const before = question.documents;
		const after = documents instanceof Error ? null : hashEach(documents);
		const changedDocuments = before && after ? Object.keys({ ...before, ...after }).filter((name) => before[name] !== after[name]).sort() : [];
		// The record comes first, so it also holds an answer that a check below refuses.
		// Only the decision counts for an unverified check. The workflow never reads one out of the text.
		const decision = question.kind === 'not-verified' ? (resumeData.decision ?? null) : null;
		const entry = { kind: question.kind, phase: state.phase, question: state.question.text, check: question.check ?? null, decision, answer: resumeData.answer, at: new Date().toISOString(), changedDocuments, document: question.document ?? null, findings: question.findings ?? [] };
		// The run state keeps each answer until its write succeeds.
		question.unsaved = [...(question.unsaved ?? []), entry];
		// A change folder that is gone gets no write: it would make a new folder in its place.
		if (existsSync(state.changeDir)) {
			const failed = await addAnswers(state.changeDir, question.folder, question.unsaved).then(() => null, (error: Error) => error.message);
			if (failed) return refuse(`The answer cannot be saved in ${join(state.changeDir, question.folder, 'answers.json')}: ${failed}\nCorrect that file, then answer.\n`);
			delete question.unsaved;
		}
		// Without a usable answer, the run waits again with the same question.
		if (question.kind === 'not-verified' ? !decision : !resumeData.answer.trim()) return { ...state, question };
		if (batch && !existsSync(codePath)) {
			// The work of this batch was only in that folder, and the agent sessions belong to it.
			const gone = `The worktree of this batch is gone: ${codePath}. Put it back at that path, then answer. If its work is lost, use "start" to do the section again.\n`;
			return { ...state, question: { ...question, text: gone + question.text.replace(gone, '') } };
		}
		if (documents instanceof Error) return refuse(`The documents of the change cannot be read: ${documents.message}\nPut them back in ${state.changeDir}, then answer.\n`);
		const documentsHash = hash(documents);
		if (!before || changedDocuments.length > 0) {
			const problem = await validate(state.settings.change, state.settings.store).then(() => null, (error: Error) => `${error.message.trim()}\nCorrect the documents, then answer.\n`);
			if (problem) return refuse(problem);
		}
		// Without a batch, the next pick takes the lock.
		const locked = batch && (await lockWorktree(codePath, state.owner).catch((error: Error) => error.message));
		if (locked) return { ...state, question: { ...question, text: `${locked}\n${question.text.replace(`${locked}\n`, '')}` } };
		if (batch) {
			// You can correct the spec before you answer. The old review is then void.
			if (documentsHash !== batch.documentsHash) {
				// A commit without a code commit can still go back to the review. With one, the review is over.
				if (next === 'decide' || (next === 'commit' && !batch.codeCommit)) next = 'review';
				// The next review gives each difference a state again, on the basis of the new documents.
				if (next !== 'commit') {
					batch = dropStaleAmendments(batch, documents);
					batch = { ...batch, differences: batch.differences.map((difference) => ({ ...difference, state: null, reason: null, finding: null, toTask: null })) };
				}
			}
			batch = { ...batch, documentsHash };
			if (newRounds) batch = { ...batch, ordered: [], roundLimit: batch.round + (next === 'implement' ? 0 : 1) + state.settings.maxRounds - 1 };
		}
		// A pick has no agent that could use the answer.
		const given = decision ? `On the check "${question.check}", the decision is ${decision}. ${resumeData.answer}`.trim() : resumeData.answer;
		const answer = next === 'pick' ? null : [state.answer, given].filter(Boolean).join('\n');
		// No agent starts before each unverified check has its decision.
		if (question.more?.length) {
			const following = askCheck({ ...state, batch }, question.more);
			return { ...following, question: { ...following.question!, documents: after }, answer };
		}
		return { ...state, batch, question: null, phase: next, answer };
	},
});

/** One pass goes from the pick to the commit. A fix round starts the next pass at the implementer. */
const pass = createWorkflow({ id: 'pass', inputSchema: RunState, outputSchema: RunState })
	.then(pick)
	.then(implement)
	.then(test)
	.then(reviewStep)
	.then(decideStep)
	.then(commitStep)
	.then(askUser)
	.commit();

const Result = z.object({ change: z.string(), report: z.string(), batches: z.number(), branch: z.string(), worktree: z.string().nullable() });

const report = createStep({
	id: 'report',
	inputSchema: RunState,
	outputSchema: Result,
	execute: async ({ inputData }) => {
		await unlockWorktree(inputData.settings.codePath, inputData.owner);
		return {
			change: inputData.settings.change,
			report: join(inputData.changeDir, 'runs', 'report.md'),
			batches: (await approvedBatches(inputData.changeDir)).length,
			branch: branchOf(inputData.settings),
			// A branch that you already merged can be checked out in your own folder.
			worktree: await findWorktree(inputData.settings).catch(() => null),
		};
	},
});

export const openspecWorkflow = createWorkflow({ id: 'openspec-development', inputSchema: Settings, outputSchema: Result })
	.then(validateStep)
	.then(prepare)
	.dountil(pass, async ({ inputData }) => inputData.phase === 'finished')
	.then(report)
	.commit();

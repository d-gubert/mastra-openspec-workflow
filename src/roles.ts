import { agentEnv, ask, type Role } from './agents.js';
import { deleteGuard } from './delete-guard.js';
import { sessionTmp } from './env.js';
import { type Amendment, type AnswerRecord, type Check, type CheckDecision, type Decision, type Finding, type Fix, Pick, Review, Verdict, type WorkOrder, WorkResult } from './schemas.js';
import { expectedBatch, nextTaskNumber, type Section } from './tasks.js';
import { correctionsSection, type GapEntry } from './templates.js';
import { join } from 'node:path';
import type { z } from 'zod';
import type { ClaudeSDKOptions } from '@mastra/claude';

export type Context = { change: string; store: string; codePath: string; changeDir: string; agentTimeoutMinutes?: number };
type Turn = Context & { sessionId: string };
type SectionId = number | 'final';

const NO_PUBLISH = ['Bash(git push:*)', 'Bash(git commit:*)', 'Bash(git reset:*)', 'Bash(git stash:*)', 'Bash(git checkout:*)', 'Bash(git switch:*)', 'Bash(gh:*)', 'Bash(npm publish:*)'];
const append = (text: string) => ({ type: 'preset' as const, preset: 'claude_code' as const, append: text });
const under = (tool: string, folder: string) => `${tool}(/${folder}/**)`;
const shellRules = (tmp: string) => `
- Your shell is /bin/bash, version 3.2. It has no \`mapfile\` and no associative arrays.
- Your temporary folder is ${tmp}, and \`$TMPDIR\` names it. Put each temporary file there.`;

const COMMON = `You are one agent of an automated workflow. Nobody reads your messages during the run and nobody answers a prompt. Your answer is the structured output.
Never commit, push, publish, or open a pull request. Write no files in the store: the workflow ticks tasks, writes gaps.md and makes the commits.
design.md can have a section "Corrections". A correction replaces the old statement in the design or in a task text, so follow the new one. The last correction of a statement counts.`;

const IMPLEMENTER = `${COMMON}
You are the implementer. The work order names the change, the store, the code folder and the task numbers.
- Do only the listed tasks, then stop. Do not start another task, even a small one that a listed task prepares.
- Edit only the code folder. Do NOT tick the checkboxes in tasks.md, although the skill says so. The workflow ticks them after the review.
- Run the checks that each task names, and report each one with its real result.
- Write each difference from the spec, the design or the task text in "deviations", one entry for each difference. Write only new ones: do not repeat a difference that you reported before in this session.
- If the skill tells you to pause or to ask, stop: answer with the status "paused" and one clear question. Do not guess. In all other cases "question" is null.
- In a fix round, do only the listed fixes. Each fix has a "doneWhen" that must become true.
- "gaps" in the work order are documented limits of earlier work. They are decided: do not remove such a limit unless a task or a fix asks for it.`;

const REVIEWER = `${COMMON}
You are the reviewer. You change no files in the code folder and none in the store. Do not write through Bash either. If you must try something out, use your temporary folder.
- Report only on the listed tasks: the requirements, scenarios and design decisions that these tasks must deliver. Say nothing about work that belongs to other tasks, whether it is present or absent.
- The checkboxes in tasks.md stay open until the approval. An open checkbox of a listed task is not a finding.
- Read the code and the tests yourself. A statement in the message that something is done is not evidence.
- The workflow ran the test commands; use its results. Run the other checks that each listed task names, and report each one in "checks". Each failed check also needs a finding.
- A finding has the severity that the verify skill gives it. Do not raise or lower it. The finding of a skipped check is the exception: it is a WARNING.
- Each contradiction of the spec, the proposal, the design or a task text is a finding, also a small one that works. In its "contradicts", name each kind of document that the work contradicts: "spec", "proposal", "design" or "task". The list is empty for every other finding.
- If the design or a task text is wrong and the work is right, still report the finding. Put the proof that the document is wrong in its "evidence": the arbiter does not see the code.
- A finding with the decision "amend" is decided. design.md gets its correction only at the commit, so do not report it again.
- Give each difference in the message exactly one entry in "differences", with a reason:
  - "raised": it contradicts a document. "finding" names the finding for it.
  - "accepted": it contradicts no document and needs no more work. "finding" is null, and there is no finding about it.
  - "deferred": it contradicts no document, and it depends on work that does not exist yet. "finding" names a finding with an empty "contradicts". The reason names the missing work, not a task: the arbiter finds the task.
- Finding IDs continue from the number in the message. A finding keeps its ID in later rounds.
- "notVerified" has only checks that apply to the listed tasks and that you tried and could not do, each with the reason.
- A check that did not run never has the result "pass". The user decides on a check that you cannot do.
- After the decision "waive", "gap" or "project", report that check in "checks" with the result "skipped" and the ID of the answer in "answer". Do not try it again, and do not put it in "notVerified". No other check can have the result "skipped".
  - After "waive", "finding" is null, and there is no finding about the check.
  - After "gap" or "project", "finding" names a finding for this check alone, with the severity WARNING and an empty "contradicts". In a later round, name the same finding. Do not report it again if it is already decided.
- After the decision "run", try the check again, with the text of the user. If you still cannot do it, put it in "notVerified".
- A documented gap in the message is a decided limit. While its "Look again" condition is false for the reviewed work, report no finding about that limit.
- If the reviewed work makes that condition true, you must report a finding with a new ID that names the gap ID. This also applies to a gap in the list "Already decided".`;

const ARBITER = `${COMMON}
You are the arbiter. You decide, and you do not write code. You see one section of tasks.md and the review, not the code and not the diff. You can read the documents of the change to decide about scope.

When you pick a batch, you also select the documented gaps that matter for its tasks. A gap matters if the tasks use or change the thing that has the limit, or if they can make its "Look again" condition true. Leave out each other gap. The agents of the batch treat a selected gap as decided.

Give each finding of the review exactly one route:
- fix: the implementer fixes it now.
- gap: a documented limit. Add an entry in "gaps".
- task: a new task in this change, for a later batch. Add an entry in "newTasks" with the place "change".
- project: a task outside the proposal. Add an entry in "newTasks" with the place "project" and the number null.
- move: the finding says that a requirement is missing, and an open task of a later section already covers that requirement. Or a difference with the state "deferred" names the finding, and an open task of a later section brings the missing work. Name the task in "toTask".
- reject: the finding is wrong. Give the proof in "evidence". An opinion is no proof.
- amend: the work is right, and the design or a task text is wrong. Add entries in "amendments": at least one for each document in "contradicts" of the finding, and none for another document. Only a finding below CRITICAL with "design", "task" or both in "contradicts" can have this route.
  - "old" quotes the wrong statement word for word from design.md or tasks.md. "new" replaces it. Give a "reason", and in "evidence" the proof that the document is wrong, for example that the installed library has no such field.
  - If the code is wrong, or if you have no proof that the document is wrong, the route is not amend.
  - Never amend a document only to accept work that is easier than the plan.

A check with the result "skipped" is one that the user excused. If it names a finding of this review, give that finding the route that the user chose: gap or project. This choice replaces the rules by severity for that finding.

A difference with the state "deferred" in the review is a proposal of the reviewer. Read tasks.md. If an open task of a later section brings the work that its reason names, give its finding the route move with that task. The review of that task then decides on the difference. If no such task exists, give the finding another route by the rules below.

Rules by severity:
- CRITICAL: always fix. Never gap, task, project or amend. Only move or reject can replace fix, and only when their conditions hold.
- WARNING: fix if a spec scenario fails or has no test, or if the code breaks a design decision. Amend replaces this fix if the decision or the task text is wrong. Gap if the spec still holds and the limit is acceptable. Task if the fix is in the scope of the proposal but needs a later task to exist first. Project if the fix is outside the proposal.
- SUGGESTION: gap is the default. Task if it is in scope and worth the work. Project if it is outside the proposal. Fix only if another finding, not a SUGGESTION, needs a fix in this verdict.
- If users notice a documented gap, also add a new task that puts the limit in the feature docs.

Then give one verdict:
- fix: at least one finding has the route fix. "fixes" has one entry for each of them.
- commit: no finding has the route fix, each check passes or is skipped, and "notVerified" is empty. Write "storeCommit" ("Approve section N of <change>"). If the batch changed the code, write "codeCommit" (Conventional Commits, one line). If it changed no code, "codeCommit" is null.
- stop: a spec or the proposal is wrong or contradicts itself, the design or a task text is wrong and amend is not allowed, a check in "notVerified" stays open, or you cannot decide by these rules. Write one "question" for the user. Never change a spec to match the code, and never order a fix that breaks a spec.
  - If a spec or the proposal is wrong, always use this verdict, and fill "documentStop": the document, "spec" or "proposal", and the IDs of the findings that show it. In all other cases "documentStop" is null.
Give the reason of each decision in one short sentence.`;

export function optionsFor(role: Role, { codePath, changeDir, sessionId }: Turn): ClaudeSDKOptions {
	if (role === 'arbiter') {
		return { cwd: changeDir, tools: ['Read', 'Grep', 'Glob'], allowedTools: [under('Read', changeDir)], skills: [], systemPrompt: append(ARBITER) };
	}
	const tmp = sessionTmp(sessionId);
	const guard = deleteGuard({ tmp, allowed: role === 'implementer' ? [tmp, codePath] : [tmp], protectedPaths: [join(codePath, '.git')] });
	const hooks = { PreToolUse: [{ matcher: 'Bash', hooks: [guard] }] };
	const shared = { cwd: codePath, additionalDirectories: [changeDir, tmp], disallowedTools: NO_PUBLISH, env: agentEnv(tmp), hooks };
	return role === 'implementer'
		? {
				...shared,
				tools: ['Bash', 'Read', 'Grep', 'Glob', 'Edit', 'Write', 'Skill'],
				allowedTools: ['Bash', 'Read', 'Grep', 'Glob', under('Edit', codePath), under('Edit', tmp)],
				skills: ['openspec-apply-change'],
				systemPrompt: append(IMPLEMENTER + shellRules(tmp)),
			}
		: {
				...shared,
				tools: ['Bash', 'Read', 'Grep', 'Glob', 'Skill'],
				allowedTools: ['Bash', 'Read', 'Grep', 'Glob'],
				skills: ['openspec-verify-change'],
				systemPrompt: append(REVIEWER + shellRules(tmp)),
			};
}

function send<T>(role: Role, turn: Turn, schema: z.ZodType<T>, message: string, check?: (answer: T) => string[]): Promise<T> {
	return ask({ role, sessionId: turn.sessionId, schema, message, options: optionsFor(role, turn), check, timeoutMinutes: turn.agentTimeoutMinutes });
}

const json = (value: unknown) => JSON.stringify(value, null, 2);
const joined = (tasks: string[]) => (tasks.length > 1 ? `${tasks.slice(0, -1).join(', ')} and ${tasks.at(-1)}` : tasks[0]!);
const label = (tasks: string[]) => `${tasks.length > 1 ? 'tasks' : 'task'} ${joined(tasks)}`;

export function checkPick({ section, tasks, gaps }: Pick, sections: Section[], known: GapEntry[]): string[] {
	const problems: string[] = [];
	if (json({ section, tasks }) !== json(expectedBatch(sections))) problems.push('the batch is not the first section with an open task, or it does not have exactly the open tasks of that section');
	const unknown = gaps.filter(({ finding }) => !known.some(({ id }) => id === finding));
	if (unknown.length > 0) problems.push(`gaps.md has no gap with the ID ${unknown.map(({ finding }) => finding).join(', ')}`);
	return problems;
}

/** The arbiter picks. The parser proves that the pick is right, so a wrong one cannot start a batch. */
export function pickBatch(turn: Turn, sections: Section[], gaps: GapEntry[]): Promise<Pick> {
	const message = [
		'Read tasks.md in your working folder. Pick the next batch: the first section that has an open task ("- [ ]"), with all its open tasks. Skip a section without an open task. Send only the section number, the task numbers and the gaps.',
		gaps.length > 0
			? `In "gaps", name each documented gap that matters for these tasks: its ID in "finding", and the reason in one short sentence. The documented gaps:\n\n${gaps.map(({ text }) => text).join('\n\n')}`
			: 'The change has no documented gap, so "gaps" is an empty list.',
	].join('\n\n');
	return send('arbiter', turn, Pick, message, (pick) => checkPick(pick, sections, gaps));
}

export function implement(turn: Turn, order: WorkOrder, answer: string | null): Promise<WorkResult> {
	const lines = [`Run \`openspec-apply-change\` on \`${order.change}\` for ${label(order.tasks)}.`, '', 'Work order:', json(order)];
	if (answer) lines.push('', `The user answers your question or a problem of the run: ${answer}`, 'Continue this work order.');
	return send('implementer', turn, WorkResult, lines.join('\n'), (result) => {
		const problems = result.tasksDone.filter((task) => !order.tasks.includes(task)).map((task) => `task ${task} is not in the work order`);
		if (result.status === 'paused' && !result.question?.trim()) problems.push('a paused result needs a question');
		return problems;
	});
}

export type ReviewInput = {
	section: SectionId;
	tasks: string[];
	round: number;
	files: string[];
	testResults: z.infer<typeof Check>[];
	/** The open differences: each one needs a state from this review. */
	differences: { id: string; text: string; deferredBefore: boolean; reason: string | null }[];
	/** The questions of this batch and the answers of the user. */
	answers: AnswerRecord[];
	/** `ofBatch`: this batch decided it and did not commit yet, so a new verdict can replace the decision. */
	accepted: { finding: Finding; decision: Decision; ofBatch: boolean }[];
	fixes: Fix[];
	previous: Finding[];
	nextFinding: number;
	/** Findings whose `amend` decision is void, because you changed the statement that it replaced. */
	reopened: Finding[];
	movedHere: string[];
	/** The checks that the user excused in the approved batches. Only the final review gets them. */
	skipped: { section: SectionId; check: string; decision: CheckDecision | null; reason: string; finding: string | null }[];
	/** The full text of each documented gap that the batch gets. */
	gaps: string[];
};

export function reviewMessage(turn: Context, input: ReviewInput): string {
	const lines = [
		input.section === 'final'
			? `Run \`openspec-verify-change\` on \`${turn.change}\` for the whole change: all tasks, all requirements, all scenarios and all design decisions.`
			: `Run \`openspec-verify-change\` on \`${turn.change}\` for ${label(input.tasks)}.`,
		`Store: ${turn.store}. Code folder: ${turn.codePath}. Round: ${input.round}.`,
		`The next new finding has the ID ${input.section}-${input.nextFinding}.`,
		'',
		`Changed files:\n${input.files.map((file) => `- ${file}`).join('\n') || '- none'}`,
		`Test results of the workflow:\n${json(input.testResults)}`,
	];
	if (input.differences.length > 0) {
		const describe = ({ id, text, deferredBefore, reason }: ReviewInput['differences'][number]) =>
			`- ${id}: ${text}${deferredBefore ? ` (An earlier review deferred it${reason ? `: ${reason}` : ''}. Give it the state raised or accepted.)` : ''}`;
		lines.push(`Differences that the implementer reports. Check each one, and give each ID one state in "differences":\n${input.differences.map(describe).join('\n')}`);
	} else lines.push('No difference needs a state, so "differences" is an empty list.');
	if (input.answers.length > 0) {
		const given = input.answers.map(({ id, question, check, decision, answer }) => ({ id, question, ...(check && { check, decision }), answer }));
		lines.push(`Questions of the run in this batch, with the answers of the user:\n${json(given)}`);
	}
	const excused = excusing(input.answers);
	if (excused.length > 0) {
		const describe = ({ id, check, decision }: AnswerRecord) => `- answer ${id}, decision ${decision}: ${check}`;
		lines.push(`The user excused these checks. Report each one in "checks" with the result "skipped" and its answer ID:\n${excused.map(describe).join('\n')}`);
	}
	if (input.skipped.length > 0) {
		lines.push(`Checks that the user excused in earlier batches. Each one is decided. Do not try them, and do not report them in "findings", "checks" or "notVerified":\n${json(input.skipped)}`);
	}
	if (input.gaps.length > 0) {
		lines.push(`Documented gaps. Each one is decided. Report a new finding that names the gap only if its "Look again" condition is true for the reviewed work:\n\n${input.gaps.join('\n\n')}`);
	}
	if (input.reopened.length > 0) {
		lines.push(`The user changed a statement that a correction replaced, so the decision "amend" on these findings is void. Check each one against the current documents. Report each one that still holds, with its old ID:\n${json(input.reopened)}`);
	}
	if (input.movedHere.length > 0) lines.push(`Requirements that this review must also cover:\n${input.movedHere.map((item) => `- ${item}`).join('\n')}`);
	if (input.accepted.length > 0) {
		// A difference that lost its state can need its old finding again.
		const reopen = input.differences.length > 0 && input.accepted.some(({ ofBatch }) => ofBatch);
		const decided = input.accepted.map(({ finding, decision, ofBatch }) => `- ${finding.id} ${finding.title} (${decision.route}${reopen && ofBatch ? ', of this batch' : ''})`);
		lines.push(`Already decided. Do not report these again:\n${decided.join('\n')}`);
		if (reopen) {
			lines.push('One exception: an open difference in the list above can need a finding "of this batch" for the state "raised" or "deferred". Then report that finding again, with its old ID. The arbiter decides on it again.');
		}
	}
	if (input.fixes.length > 0) {
		lines.push(
			`These fixes were ordered since your last review:\n${json(input.fixes)}`,
			`Check that part again. Report each finding that still holds, with its old ID, and new findings that the fixes caused. Do not report a finding that is fixed. Your previous findings:\n${json(input.previous)}`,
		);
	}
	return lines.join('\n\n');
}

function checkDifferences({ differences, findings }: Review, input: ReviewInput): string[] {
	const problems: string[] = [];
	for (const { id, deferredBefore } of input.differences) {
		const given = differences.filter((difference) => difference.id === id);
		if (given.length !== 1) {
			problems.push(`the difference ${id} needs exactly one state in "differences"`);
			continue;
		}
		const { state, finding: findingId } = given[0]!;
		if (state === 'accepted') {
			if (findingId !== null) problems.push(`${id} is accepted, so its "finding" is null`);
			continue;
		}
		if (state === 'deferred' && input.section === 'final') problems.push(`${id}: the final review cannot defer a difference`);
		else if (state === 'deferred' && deferredBefore) problems.push(`${id} was deferred before, so give it the state raised or accepted`);
		const finding = findings.find((candidate) => candidate.id === findingId);
		if (!finding) problems.push(`${id}: the state ${state} needs a finding of this review`);
		else if (state === 'raised' && finding.contradicts.length === 0) problems.push(`${id} is raised, so "contradicts" of ${finding.id} must name each document that the work contradicts`);
		else if (state === 'deferred' && finding.contradicts.length > 0) problems.push(`${id}: a difference that contradicts a document cannot be deferred, and ${finding.id} contradicts ${finding.contradicts.join(', ')}`);
	}
	for (const { id } of differences) if (!input.differences.some((open) => open.id === id)) problems.push(`${id} is not an open difference of this review`);
	return problems;
}

/** The answers that excuse a check. The newest decision on a check counts, and `run` excuses nothing. */
function excusing(answers: AnswerRecord[]): AnswerRecord[] {
	const newest = new Map(answers.filter(({ decision }) => decision).map((answer) => [answer.check, answer]));
	return [...newest.values()].filter(({ decision }) => decision !== 'run');
}

function checkSkipped({ checks, findings }: Review, input: ReviewInput): string[] {
	const problems: string[] = [];
	const excused = excusing(input.answers);
	const skipped = checks.filter(({ result }) => result === 'skipped');
	for (const { id, check, decision } of excused) {
		if (skipped.filter(({ answer }) => answer === id).length !== 1) problems.push(`the answer ${id} (${decision}: ${check}) needs exactly one check with the result skipped`);
	}
	const used = new Set<string>();
	for (const { command, answer, finding: findingId } of skipped) {
		const given = excused.find(({ id }) => id === answer);
		if (!given) {
			problems.push(`the check "${command}" cannot be skipped: its "answer" must name a decision waive, gap or project of this batch`);
			continue;
		}
		if (given.decision === 'waive') {
			if (findingId !== null) problems.push(`the check "${command}" is waived, so its "finding" is null`);
			continue;
		}
		// In a later round, the finding can already have its route. Then the review does not report it again.
		const before = input.accepted.find(({ finding, decision, ofBatch }) => ofBatch && finding.id === findingId && decision.route === given.decision);
		const finding = findings.find(({ id }) => id === findingId) ?? before?.finding;
		if (finding?.severity !== 'WARNING') problems.push(`the check "${command}" needs a finding with the severity WARNING`);
		else if (used.has(finding.id)) problems.push(`${finding.id} stands for two skipped checks, and each one needs its own finding`);
		else used.add(finding.id);
	}
	return problems;
}

export function checkReview(review: Review, input: ReviewInput): string[] {
	const problems: string[] = [];
	const known = new Set([...input.previous.map(({ id }) => id), ...input.reopened.map(({ id }) => id), ...input.accepted.map(({ finding }) => finding.id)]);
	const seen = new Set<string>();
	for (const { id, task } of review.findings) {
		const [prefix, number] = id.split('-');
		if (seen.has(id)) problems.push(`the finding ID ${id} appears twice`);
		seen.add(id);
		if (prefix !== String(input.section) || (!known.has(id) && Number(number) < input.nextFinding)) problems.push(`${id} is not a known ID and not a new ID from ${input.section}-${input.nextFinding}`);
		if (task && !input.tasks.includes(task)) problems.push(`${id} is about task ${task}, which is not in this review`);
	}
	if (review.checks.some((check) => check.result === 'fail') && review.findings.length === 0) problems.push('a failed check needs a finding');
	return [...problems, ...checkSkipped(review, input), ...checkDifferences(review, input)];
}

/** The reviewer gets one more try for the checks that it could not do. */
export async function review(turn: Turn, input: ReviewInput, answer: string | null): Promise<Review> {
	const check = (result: Review) => checkReview(result, input);
	const message = reviewMessage(turn, input) + (answer ? `\n\nThe user answers a problem of the run: ${answer}` : '');
	const first = await send('reviewer', turn, Review, message, check);
	if (first.notVerified.length === 0) return first;
	return send(
		'reviewer',
		turn,
		Review,
		`You could not verify these checks:\n${json(first.notVerified)}\nTry each one once more. Then send the complete review again, with all findings and all checks.`,
		check,
	);
}

export type DecideInput = {
	section: SectionId;
	tasks: string[];
	round: number;
	review: Review;
	testResults: z.infer<typeof Check>[];
	/** True if the tested code is not the code of HEAD, so a commit verdict needs a message for the code commit. */
	codeChanged: boolean;
	sections: Section[];
	/** The text of design.md, or an empty text without one, and the text of tasks.md. */
	documents: { design: string; task: string };
	/** The questions of this batch and the answers of the user. */
	answers: AnswerRecord[];
};

const flat = (value: string) => value.replace(/\s+/g, ' ').trim();

/** True if the named document still has the statement that the amendment replaces. White space does not count. */
export function quotes({ document, old }: Amendment, documents: DecideInput['documents']): boolean {
	// A correction of a task text is in design.md, so it can be corrected there.
	const texts = document === 'design' ? [documents.design] : [documents.task, correctionsSection(documents.design)];
	return !!flat(old) && texts.some((content) => flat(content).includes(flat(old)));
}

/** The rules of the route `amend` for one finding and its amendments. */
function checkAmend({ id, severity, contradicts }: Finding, amendments: Amendment[], documents: DecideInput['documents']): string[] {
	const problems: string[] = [];
	if (severity === 'CRITICAL') problems.push(`${id} is CRITICAL, so the route amend is not allowed`);
	const allowed = contradicts.filter((kind) => kind === 'design' || kind === 'task');
	if (allowed.length === 0 || allowed.length < contradicts.length) {
		problems.push(`${id}: the route amend needs a finding that contradicts only the design or a task text, and its "contradicts" is [${contradicts.join(', ')}]`);
		return problems;
	}
	for (const kind of allowed) if (!amendments.some(({ document }) => document === kind)) problems.push(`${id}: the route amend needs an entry in amendments for the document ${kind}`);
	for (const amendment of amendments) {
		const { document, old, evidence } = amendment;
		if (!allowed.includes(document)) problems.push(`${id} does not contradict the document ${document}, so it cannot have an amendment for it`);
		if (!evidence.trim()) problems.push(`${id}: an amendment needs evidence`);
		if (!quotes(amendment, documents)) {
			problems.push(`${id}: "old" must quote a statement of ${document === 'design' ? 'design.md' : 'tasks.md'} word for word, and this text is not in it: ${old}`);
		}
	}
	return problems;
}

/** The skipped checks of the review that have a finding, each with the route that the user chose. */
function skippedFindings({ review, answers }: DecideInput) {
	return review.checks.flatMap(({ command, result, finding, answer }) => {
		const given = answers.find(({ id }) => id === answer);
		return result === 'skipped' && finding && given ? [{ command, finding, decision: given.decision, reason: given.answer }] : [];
	});
}

export function checkVerdict(verdict: Verdict, input: DecideInput): string[] {
	const problems: string[] = [];
	const { findings, checks, notVerified } = input.review;
	const route = new Map(verdict.decisions.map((decision) => [decision.finding, decision]));
	const same = (left: string[], right: string[]) => left.length === right.length && [...left].sort().join() === [...right].sort().join();
	if (verdict.verdict === 'stop') {
		if (!verdict.question?.trim()) problems.push('the verdict stop needs a question');
		const named = verdict.documentStop?.findings;
		if (named && (named.length === 0 || named.some((id) => !findings.some((finding) => finding.id === id)))) problems.push('documentStop must name at least one finding, and only findings of this review');
		return problems;
	}
	if (verdict.documentStop) problems.push('only the verdict stop can have documentStop');
	if (!same(verdict.decisions.map(({ finding }) => finding), findings.map(({ id }) => id))) problems.push('each finding of the review needs exactly one decision, and no other finding can have one');

	for (const finding of findings) {
		const { id, severity } = finding;
		const decision = route.get(id);
		if (!decision) continue;
		if (decision.route === 'amend') problems.push(...checkAmend(finding, verdict.amendments.filter((amendment) => amendment.finding === id), input.documents));
		if (severity === 'CRITICAL' && ['gap', 'task', 'project'].includes(decision.route)) problems.push(`${id} is CRITICAL, so the route ${decision.route} is not allowed`);
		if (decision.route === 'reject' && !decision.evidence?.trim()) problems.push(`${id}: the route reject needs evidence`);
		if (decision.route === 'move') {
			const later = input.sections.filter(({ number }) => input.section !== 'final' && number > input.section).flatMap(({ tasks }) => tasks);
			if (input.section === 'final') problems.push(`${id}: the final review cannot move a requirement`);
			else if (!later.some((task) => task.number === decision.toTask && !task.done)) problems.push(`${id}: toTask must be an open task of a later section`);
		}
		if (decision.route === 'gap' && !verdict.gaps.some(({ finding }) => finding === id)) problems.push(`${id}: the route gap needs an entry in gaps`);
		const place = { task: 'change', project: 'project' }[decision.route as string];
		if (place && !verdict.newTasks.some((task) => task.finding === id && task.place === place)) problems.push(`${id}: the route ${decision.route} needs an entry in newTasks with the place ${place}`);
	}

	for (const { command, finding, decision } of skippedFindings(input)) {
		const given = route.get(finding)?.route;
		if (given && given !== decision) problems.push(`${finding} stands for the skipped check "${command}", so its route is ${decision}, which the user chose`);
	}

	const toFix = findings.filter(({ id }) => route.get(id)?.route === 'fix');
	if (toFix.length > 0 && toFix.every(({ severity }) => severity === 'SUGGESTION')) problems.push('a SUGGESTION alone does not start a fix round');
	if (!same([...new Set(verdict.fixes.map(({ finding }) => finding))], toFix.map(({ id }) => id))) problems.push('"fixes" must cover exactly the findings with the route fix');
	const outside = verdict.fixes.filter(({ task }) => task && !input.tasks.includes(task));
	if (outside.length > 0) problems.push(`a fix names a task outside this batch: ${outside.map(({ task }) => task).join(', ')}`);
	for (const { finding } of verdict.gaps) if (route.get(finding)?.route !== 'gap') problems.push(`gaps has an entry for ${finding}, which does not have the route gap`);

	for (const { finding } of verdict.amendments) if (route.get(finding)?.route !== 'amend') problems.push(`amendments has an entry for ${finding}, which does not have the route amend`);

	const free = new Map<number, number>();
	for (const task of verdict.newTasks) {
		if (!['gap', 'task', 'project'].includes(route.get(task.finding)?.route ?? '')) problems.push(`newTasks has an entry for ${task.finding}, which has no route that allows it`);
		if (task.place === 'project') {
			if (task.number !== null) problems.push('a project task has the number null');
			continue;
		}
		const section = Number(task.number?.split('.')[0]);
		if (!input.sections.some(({ number, tasks }) => number === section && tasks.length > 0)) {
			problems.push('a new task of the change needs a number in a section that exists');
			continue;
		}
		const next = free.get(section) ?? Number(nextTaskNumber(input.sections, section).split('.')[1]);
		if (task.number !== `${section}.${next}`) problems.push(`the next free number in section ${section} is ${section}.${next}, not ${task.number}`);
		free.set(section, next + 1);
	}

	if (verdict.verdict === 'fix' && toFix.length === 0) problems.push('the verdict fix needs a finding with the route fix');
	if (verdict.verdict === 'commit') {
		if (toFix.length > 0) problems.push('the verdict commit is not allowed while a finding has the route fix');
		if (notVerified.length > 0) problems.push('the verdict commit is not allowed while a check is not verified: use stop');
		if ([...checks, ...input.testResults].some(({ result }) => result === 'fail')) problems.push('the verdict commit is not allowed while a check fails');
		if (!verdict.storeCommit?.trim()) problems.push('the verdict commit needs storeCommit');
		if (input.codeChanged && !verdict.codeCommit?.trim()) problems.push('the batch changed the code, so the verdict commit needs codeCommit');
		if (!input.codeChanged && verdict.codeCommit !== null) problems.push('the batch changed no code, so codeCommit is null');
	}
	return problems;
}

export function decide(turn: Turn, input: DecideInput, answer: string | null): Promise<Verdict> {
	const section = input.sections.find(({ number }) => number === input.section);
	const message = [
		input.section === 'final'
			? `This is the final review of the whole change \`${turn.change}\`. All tasks are done. The store commit is "Approve the final review of ${turn.change}". No requirement can move.`
			: `Review of ${label(input.tasks)} of \`${turn.change}\`, round ${input.round}. The section in tasks.md:\n\n${section?.markdown.trim()}`,
		`The review:\n${json({ ...input.review, checks: [...input.testResults, ...input.review.checks] })}`,
		input.codeChanged ? 'The batch changed the code, so a commit verdict needs "codeCommit".' : 'The batch changed no code, so "codeCommit" is null.',
	];
	const chosen = skippedFindings(input).filter(({ finding }) => input.review.findings.some(({ id }) => id === finding));
	if (chosen.length > 0) {
		const describe = ({ finding, decision, command, reason }: (typeof chosen)[number]) => `- ${finding}: the route ${decision}, for the skipped check "${command}".${reason.trim() ? ` The reason of the user: ${reason.trim()}` : ''}`;
		message.push(`The user chose the route of these findings:\n${chosen.map(describe).join('\n')}`);
	}
	if (answer) message.push(`The run stopped, and the user answers: ${answer}\nGive a new verdict on this review with that answer.`);
	return send('arbiter', turn, Verdict, message.join('\n\n'), (verdict) => checkVerdict(verdict, input));
}


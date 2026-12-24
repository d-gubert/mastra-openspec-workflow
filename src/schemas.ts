import { z } from 'zod';

const taskNumber = z.string().regex(/^\d+\.\d+$/, 'a task number looks like 2.1');
/** `2-1` is the first finding of section 2. The final review uses `final-1`. */
const findingId = z.string().regex(/^(\d+|final)-\d+$/, 'a finding ID looks like 2-1 or final-1');
const text = z.string().min(1);
/** `2-d1` is the first difference that the implementer of section 2 reported. */
const differenceId = z.string().regex(/^(\d+|final)-d\d+$/, 'a difference ID looks like 2-d1 or final-d1');

export const Batch = z.strictObject({
	section: z.number().int().positive(),
	tasks: z.array(taskNumber).min(1),
});

/** The answer of the arbiter to a pick: the batch, and the documented gaps that matter for it. */
export const Pick = Batch.extend({ gaps: z.array(z.strictObject({ finding: findingId, reason: text })) });

export const Fix = z.strictObject({ finding: text, task: taskNumber.nullable(), action: text, doneWhen: text });

export const WorkOrder = z.strictObject({
	change: text,
	tasks: z.array(taskNumber).min(1),
	round: z.number().int().positive(),
	fixes: z.array(Fix),
	/** The full text of each documented gap that the batch gets. */
	gaps: z.array(z.string()),
	store: text,
	codePath: text,
	baseCommit: text,
});

export const Check = z.strictObject({ task: taskNumber.nullable(), command: text, result: z.enum(['pass', 'fail']) });

export const WorkResult = z.strictObject({
	status: z.enum(['done', 'paused']),
	tasksDone: z.array(taskNumber),
	files: z.array(z.string()),
	checks: z.array(Check),
	deviations: z.array(z.string()),
	question: z.string().nullable(),
});

export const Severity = z.enum(['CRITICAL', 'WARNING', 'SUGGESTION']);

export const Finding = z.strictObject({
	id: findingId,
	severity: Severity,
	task: taskNumber.nullable(),
	title: text,
	evidence: text,
	recommendation: text,
	/** Each kind of document that the work contradicts. */
	contradicts: z.array(z.enum(['spec', 'proposal', 'design', 'task'])).default([]),
});

export const DifferenceState = z.enum(['raised', 'accepted', 'deferred']);

/** What the user decides on a check that the reviewer cannot do. */
export const CheckDecision = z.enum(['waive', 'gap', 'project', 'run']);
export type CheckDecision = z.infer<typeof CheckDecision>;

/** A check of the review. Only a decision of the user can give it the result `skipped`. */
export const ReviewCheck = Check.extend({
	result: z.enum(['pass', 'fail', 'skipped']),
	finding: findingId.nullable().default(null).describe('only for a skipped check after gap or project: its finding'),
	answer: z.string().nullable().default(null).describe('only for a skipped check: the ID of the answer of the user'),
});
export type ReviewCheck = z.infer<typeof ReviewCheck>;

export const Review = z.strictObject({
	findings: z.array(Finding),
	notVerified: z.array(z.strictObject({ check: text, reason: text })),
	checks: z.array(ReviewCheck),
	/** The state of each open difference that the implementer reported. */
	differences: z.array(z.strictObject({ id: differenceId, state: DifferenceState, reason: text, finding: findingId.nullable() })).default([]),
});

export const Route = z.enum(['fix', 'gap', 'task', 'project', 'move', 'reject', 'amend']);

export const Decision = z.strictObject({
	finding: findingId,
	route: Route,
	reason: text,
	toTask: taskNumber.nullable().optional().describe('only for the route move: the later task that covers the requirement'),
	evidence: z.string().nullable().optional().describe('only for the route reject: the proof that the finding is wrong'),
});

/** The text of one entry in gaps.md. The ID and the severity come from the finding. */
export const Gap = z.strictObject({ finding: findingId, title: text, gap: text, reason: text, lookAgain: text });

export const NewTask = z.strictObject({
	finding: findingId,
	place: z.enum(['change', 'project']),
	number: taskNumber.nullable().describe('the next free number in a section; null for a project task'),
	action: text,
	check: text.describe('continues the words "verify ...", for example "with a spec that reads the log line"'),
	needs: z.array(taskNumber),
});

/** A correction of one statement in the design or in a task text, for a finding with the route `amend`. */
export const Amendment = z.strictObject({
	finding: findingId,
	document: z.enum(['design', 'task']),
	old: z.string().describe('the wrong statement, quoted word for word from the document'),
	new: text.describe('the statement that replaces it'),
	reason: text,
	evidence: z.string().describe('the proof that the document is wrong'),
});

/** A stop because a spec or the proposal is wrong. Only the user can change them. */
export const DocumentStop = z.strictObject({ document: z.enum(['spec', 'proposal']), findings: z.array(findingId) });

export const Verdict = z.strictObject({
	verdict: z.enum(['commit', 'fix', 'stop']),
	decisions: z.array(Decision),
	fixes: z.array(Fix).default([]),
	gaps: z.array(Gap).default([]),
	newTasks: z.array(NewTask).default([]),
	amendments: z.array(Amendment).default([]),
	documentStop: DocumentStop.nullable().default(null).describe('only for the verdict stop, when a spec or the proposal is wrong'),
	codeCommit: z.string().nullable().default(null),
	storeCommit: z.string().nullable().default(null),
	question: z.string().nullable().default(null),
});

export type Batch = z.infer<typeof Batch>;
export type Pick = z.infer<typeof Pick>;
export type Fix = z.infer<typeof Fix>;
export type WorkOrder = z.infer<typeof WorkOrder>;
export type WorkResult = z.infer<typeof WorkResult>;
export type Finding = z.infer<typeof Finding>;
export type Review = z.infer<typeof Review>;
export type Decision = z.infer<typeof Decision>;
export type Gap = z.infer<typeof Gap>;
export type NewTask = z.infer<typeof NewTask>;
export type Amendment = z.infer<typeof Amendment>;
export type Verdict = z.infer<typeof Verdict>;

/** One difference that the implementer reported. Without a state, the next review must give it one. */
export const Difference = z.object({
	id: z.string(),
	text: z.string(),
	state: DifferenceState.nullable(),
	reason: z.string().nullable(),
	finding: z.string().nullable(),
	/** The later task that the arbiter linked to a deferred difference. */
	toTask: z.string().nullable(),
});
export type Difference = z.infer<typeof Difference>;

/** What the workflow keeps for each approved batch, in `runs/<seq>-.../approved.json`. */
export const BatchRecord = z.object({
	section: z.union([z.number(), z.literal('final')]),
	tasks: z.array(z.string()),
	rounds: z.number(),
	findings: z.array(Finding),
	decisions: z.array(Decision),
	newTasks: z.array(NewTask),
	gaps: z.array(Gap),
	amendments: z.array(Amendment).default([]),
	differences: z.array(Difference).default([]),
	skipped: z.array(ReviewCheck).default([]),
	codeCommit: z.string().nullable(),
	note: z.string().nullable(),
});
export type BatchRecord = z.infer<typeof BatchRecord>;

/** `not-verified` and `document` are questions that need more than a text from the user. */
export const QuestionKind = z.enum(['problem', 'checkpoint', 'not-verified', 'document']);
export type QuestionKind = z.infer<typeof QuestionKind>;

/** One question of a run and the answer of the user, in `answers.json`. */
export const AnswerRecord = z.object({
	id: z.string(),
	kind: QuestionKind,
	/** The phase of the run when it stopped. */
	phase: z.string(),
	question: z.string(),
	check: z.string().nullable(),
	decision: CheckDecision.nullable(),
	answer: z.string(),
	at: z.string(),
	/** The documents that changed while the run waited. */
	changedDocuments: z.array(z.string()),
	document: z.enum(['spec', 'proposal']).nullable(),
	findings: z.array(z.string()),
});
export type AnswerRecord = z.infer<typeof AnswerRecord>;

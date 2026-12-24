import { newestDifferences, skippedChecks } from './runs.js';
import type { Amendment, AnswerRecord, BatchRecord, Finding, Gap, NewTask } from './schemas.js';

const oneLine = (value: string) => value.replace(/\s+/g, ' ').trim();
const sentence = (value: string) => oneLine(value).replace(/([^.!?])$/, '$1.');
const cell = (value: string) => oneLine(value).replace(/\|/g, '\\|');

export const GAPS_HEADER = '# Documented gaps\n\nLimits that the arbiter accepted. Each ID is the ID of the review finding.\n';

export function renderGap(gap: Gap, finding: Finding): string {
	return `## ${gap.finding}: ${oneLine(gap.title)} (${finding.severity})

- Gap: ${sentence(gap.gap)}
- Reason: ${sentence(gap.reason)}
- Look again: ${sentence(gap.lookAgain)}
`;
}

export type GapEntry = { id: string; text: string };

/** The entries of gaps.md. You can edit that file, so an entry is all text from its ID to the next heading of level 1 or 2. */
export function parseGaps(markdown: string): GapEntry[] {
	return markdown.replace(/\r\n/g, '\n').split(/^(?=##? )/m).flatMap((part) => {
		const id = part.match(/^## +((?:\d+|final)-\d+)\b/)?.[1];
		return id ? [{ id, text: part.trimEnd() }] : [];
	});
}

export function appendGaps(current: string | null, entries: string[]): string | null {
	if (entries.length === 0) return current;
	return [(current ?? GAPS_HEADER).trimEnd(), ...entries.map((entry) => entry.trimEnd())].join('\n\n') + '\n';
}

export const CORRECTIONS_HEADER = '## Corrections\n\nEach entry replaces a statement of the design or of a task text. The original text stays. The last correction of a statement counts.';

export function renderCorrection({ finding, document, old, new: replacement, reason, evidence }: Amendment): string {
	return `### ${finding}: ${document === 'task' ? 'task text' : 'design'}

- Old: ${oneLine(old)}
- New: ${oneLine(replacement)}
- Reason: ${sentence(reason)}
- Evidence: ${sentence(evidence)}`;
}

/** The lines of the section "Corrections": from its heading to the next heading of level 1 or 2. A heading in a code block does not count. */
function correctionLines(lines: string[]): { start: number; end: number } | null {
	let fence = false;
	let start = -1;
	for (const [index, line] of lines.entries()) {
		if (/^\s*(```|~~~)/.test(line)) fence = !fence;
		if (fence) continue;
		if (start >= 0 && /^##? /.test(line)) return { start, end: index };
		if (start < 0 && /^## Corrections\s*$/.test(line)) start = index;
	}
	return start < 0 ? null : { start, end: lines.length };
}

export function correctionsSection(design: string): string {
	const lines = design.split('\n');
	const range = correctionLines(lines);
	return range ? lines.slice(range.start, range.end).join('\n') : '';
}

/** `current` is design.md, or null if the change has none. */
export function appendCorrections(current: string | null, amendments: Amendment[]): string | null {
	if (amendments.length === 0) return current;
	const entries = amendments.map(renderCorrection).join('\n\n');
	const lines = (current ?? '# Design\n').split('\n');
	const range = correctionLines(lines);
	if (!range) return `${lines.join('\n').trimEnd()}\n\n${CORRECTIONS_HEADER}\n\n${entries}\n`;
	const rest = lines.slice(range.end).join('\n');
	return `${lines.slice(0, range.end).join('\n').trimEnd()}\n\n${entries}\n${rest && `\n${rest}`}`;
}

export function renderTask(task: NewTask, label: string | null = task.number): string {
	const origin = [task.needs.length > 0 && `needs ${task.needs.join(', ')}`, `from ${task.finding}`].filter(Boolean).join(', ');
	const check = oneLine(task.check).replace(/^verify\s+/i, '').replace(/\.$/, '');
	return `- [ ] ${label} ${oneLine(task.action).replace(/\.$/, '')}; verify ${check} (${origin})`;
}

const name = (record: BatchRecord) => (record.section === 'final' ? 'Final review' : String(record.section));

/** The answers of a batch give the decision of each skipped check, and the stops and edits of the documents. */
export function renderReport(change: string, records: (BatchRecord & { answers?: AnswerRecord[] })[], openTasks: string[]): string {
	const complete = openTasks.length === 0 && records.at(-1)?.section === 'final';
	const decided = records.flatMap((record) =>
		record.decisions.map((decision) => ({ record, decision, finding: record.findings.find(({ id }) => id === decision.finding) })),
	);
	const warnings = decided.filter(({ decision, finding }) => finding?.severity === 'WARNING' && decision.route !== 'fix');
	const moved = decided.filter(({ decision }) => decision.route === 'move');
	const projectTasks = records.flatMap((record) => record.newTasks.filter((task) => task.place === 'project'));
	const gaps = records.flatMap((record) => record.gaps);
	const accepted = newestDifferences(records).filter(({ state }) => state === 'accepted');
	const notes = records.filter((record) => record.note);
	const amendments = records.flatMap((record) => record.amendments.map((amendment) => ({ record, amendment })));
	// Each stop for a wrong document counts. Another question counts only if you then changed a spec or the proposal.
	const documentAnswers = records.flatMap((record) =>
		(record.answers ?? []).flatMap((answer) => {
			const stopped = answer.kind === 'document';
			const changed = answer.changedDocuments.filter((file) => stopped || file === 'proposal.md' || file.startsWith('specs/'));
			return stopped || changed.length > 0 ? [{ record, answer, changed }] : [];
		}),
	);
	const became = ({ decision, finding }: ReturnType<typeof skippedChecks>[number]) => {
		if (decision === 'gap') return `gap ${finding}`;
		const task = projectTasks.findIndex((entry) => entry.finding === finding);
		return decision === 'project' ? `project task P${task + 1} (${finding})` : 'none';
	};
	const list = (lines: string[]) => (lines.length > 0 ? lines.join('\n') : 'None.');
	const table = (head: string[], rows: string[][]) =>
		rows.length > 0 ? [head, head.map(() => '---'), ...rows].map((row) => `| ${row.join(' | ')} |`).join('\n') : 'None.';

	return `# Run report: ${change}

Status: ${complete ? 'complete' : `in progress. Open tasks: ${openTasks.join(', ') || 'none; the final review is next'}`}

## Batches

${table(
	['Section', 'Tasks', 'Rounds', 'Code commit'],
	records.map((record) => [name(record), record.tasks.join(', '), String(record.rounds), record.codeCommit?.slice(0, 10) ?? 'no code change']),
)}

## Skipped warnings

Each warning that the run did not fix.

${table(
	['ID', 'Section', 'Warning', 'Route', 'Reason of the arbiter'],
	warnings.map(({ record, decision, finding }) => [decision.finding, name(record), cell(finding!.title), decision.route, cell(decision.reason)]),
)}

## Document changes

Corrections of the arbiter, stops for a wrong spec or proposal, and your edits of them during a wait.

${[
	amendments.length > 0 &&
		table(
			['ID', 'Section', 'Document', 'Old statement', 'New statement', 'Reason', 'Evidence'],
			amendments.map(({ record, amendment }) => [amendment.finding, name(record), amendment.document, cell(amendment.old), cell(amendment.new), cell(amendment.reason), cell(amendment.evidence)]),
		),
	documentAnswers.length > 0 &&
		table(
			['Section', 'Findings', 'Question', 'Your answer', 'Changed documents'],
			documentAnswers.map(({ record, answer, changed }) => [
				name(record),
				answer.findings.join(', ') || 'none',
				cell(answer.question),
				cell([answer.decision, answer.answer].filter(Boolean).join(': ')),
				cell(changed.join(', ')) || 'no document changed',
			]),
		),
]
	.filter(Boolean)
	.join('\n\n') || 'None.'}

## Accepted differences

Differences from the plan that the reviewer accepted.

${table(
	['ID', 'Section', 'Difference', 'Reason of the reviewer'],
	accepted.map(({ id, record, text, reason }) => [id, name(record), cell(text), cell(reason ?? '')]),
)}

## Skipped checks

Checks that did not run, by your decision.

${table(
	['Section', 'Check', 'Decision', 'Your reason', 'Became'],
	skippedChecks(records).map((entry) => [name(entry.record), cell(entry.check), entry.decision ?? 'unknown', cell(entry.reason) || 'no reason given', became(entry)]),
)}

## Project tasks

Tasks outside the scope of the proposal. The workflow creates no ticket.

${list(projectTasks.map((task, index) => renderTask(task, `P${index + 1}`)))}

## Documented gaps

${list(gaps.map((gap) => `- ${gap.finding}: ${oneLine(gap.title)}`))}

## Moved requirements

${list(moved.map(({ decision, finding }) => `- ${decision.finding}: ${oneLine(finding?.title ?? '')} (moved to task ${decision.toTask})`))}
${notes.length > 0 ? `\n## Notes\n\n${notes.map((record) => `- ${name(record)}: ${record.note}`).join('\n')}\n` : ''}`;
}

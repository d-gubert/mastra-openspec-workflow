import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { AnswerRecord, BatchRecord, type Difference } from './schemas.js';

const folders = async (changeDir: string) =>
	(await readdir(join(changeDir, 'runs'), { withFileTypes: true }).catch(() => [])).filter((entry) => entry.isDirectory() && /^\d{3}-/.test(entry.name)).map(({ name }) => name).sort();

export async function newBatchFolder(changeDir: string, section: number | 'final'): Promise<string> {
	const last = (await folders(changeDir)).at(-1);
	const name = `${String(Number(last?.slice(0, 3) ?? 0) + 1).padStart(3, '0')}-${section === 'final' ? 'final' : `section-${section}`}`;
	await mkdir(join(changeDir, 'runs', name), { recursive: true });
	return join('runs', name);
}

export async function save(changeDir: string, folder: string, name: string, value: unknown): Promise<void> {
	await writeFile(join(changeDir, folder, name), `${JSON.stringify(value, null, 2)}\n`);
}

/** The questions and answers of a batch folder, in their order. */
export async function readAnswers(changeDir: string, folder: string): Promise<AnswerRecord[]> {
	const file = join(changeDir, folder, 'answers.json');
	return existsSync(file) ? AnswerRecord.array().parse(JSON.parse(await readFile(file, 'utf8'))) : [];
}

/** One write for all entries, so a failure saves none of them and a retry saves none twice. */
export async function addAnswers(changeDir: string, folder: string, entries: Omit<AnswerRecord, 'id'>[]): Promise<void> {
	const answers = await readAnswers(changeDir, folder);
	// A question before the first batch can come before the folder `runs`.
	await mkdir(join(changeDir, folder), { recursive: true });
	await save(changeDir, folder, 'answers.json', [...answers, ...entries.map((entry, index) => ({ id: `a${answers.length + index + 1}`, ...entry }))]);
}

/** A batch without `approved.json` was never approved. */
async function approved(changeDir: string, folder: string): Promise<BatchRecord | null> {
	const content = await readFile(join(changeDir, 'runs', folder, 'approved.json'), 'utf8').catch(() => null);
	return content ? BatchRecord.parse(JSON.parse(content)) : null;
}

/** The approved batches of all runs of this change. */
export async function approvedBatches(changeDir: string): Promise<BatchRecord[]> {
	const records: BatchRecord[] = [];
	for (const folder of await folders(changeDir)) {
		const record = await approved(changeDir, folder);
		if (record) records.push(record);
	}
	return records;
}

export type AnsweredBatch = BatchRecord & { answers: AnswerRecord[] };

/** The approved batches, each with the questions and answers of its folder. */
export async function answeredBatches(changeDir: string): Promise<AnsweredBatch[]> {
	const batches: AnsweredBatch[] = [];
	for (const folder of await folders(changeDir)) {
		const record = await approved(changeDir, folder);
		if (record) batches.push({ ...record, answers: await readAnswers(changeDir, join('runs', folder)) });
	}
	return batches;
}

/** Each skipped check of the batches, with the decision and the reason of the user. */
export const skippedChecks = <T extends BatchRecord & { answers?: AnswerRecord[] }>(records: T[]) =>
	records.flatMap((record) =>
		record.skipped.map(({ command, finding, answer }) => {
			const given = record.answers?.find(({ id }) => id === answer);
			return { record, check: given?.check ?? command, finding, decision: given?.decision ?? null, reason: given?.answer.trim() ?? '' };
		}),
	);

/** Each difference of the approved batches. The newest record of a difference counts. */
export const newestDifferences = (records: BatchRecord[]): (Difference & { record: BatchRecord })[] => [
	...new Map(records.flatMap((record) => record.differences.map((difference) => [difference.id, { ...difference, record }] as const))).values(),
];

/** The commit before the first batch of the change. The final review compares the code with it. */
export async function firstBaseCommit(changeDir: string): Promise<string> {
	const [first] = await folders(changeDir);
	return JSON.parse(await readFile(join(changeDir, 'runs', first!, 'batch.json'), 'utf8')).baseCommit;
}

import { mastra } from './mastra/index.js';
import type { CheckDecision } from './schemas.js';
import type { Settings } from './workflow.js';

export type Outcome =
	| { status: 'done'; runId: string; result: { change: string; report: string; batches: number; branch: string; worktree: string | null } }
	| { status: 'waiting'; runId: string; question: string }
	| { status: 'failed'; runId: string; error: string };

/** Writes the last traces and metrics, and releases the databases. Call it before `process.exit`. */
export const close = () => mastra.shutdown();

const workflow = () => mastra.getWorkflow('openspecWorkflow');

function outcome(runId: string, result: { status: string; result?: unknown; error?: unknown; steps?: Record<string, unknown> }): Outcome {
	if (result.status === 'success') return { status: 'done', runId, result: result.result as never };
	if (result.status === 'suspended') return { status: 'waiting', runId, question: findQuestion(result) ?? 'The run waits, but it has no question.' };
	return { status: 'failed', runId, error: result.error instanceof Error ? result.error.message : JSON.stringify(result.error ?? result.status) };
}

/** The question is in the suspend payload of the step ask-user, which Mastra nests below the loop. */
function findQuestion(value: unknown): string | null {
	if (!value || typeof value !== 'object') return null;
	const payload = (value as { suspendPayload?: { question?: unknown } }).suspendPayload;
	if (typeof payload?.question === 'string') return payload.question;
	for (const child of Object.values(value)) {
		const found = findQuestion(child);
		if (found) return found;
	}
	return null;
}

export async function startRun(settings: Settings): Promise<Outcome> {
	const run = await workflow().createRun();
	console.log(`run ${run.runId}`);
	return outcome(run.runId, await run.start({ inputData: settings as never }));
}

export async function answerRun(runId: string, answer: string, decision?: CheckDecision): Promise<Outcome> {
	const saved = await workflow().getWorkflowRunById(runId);
	if (!saved) throw new Error(`There is no run ${runId}`);
	if (saved.status !== 'suspended') throw new Error(`The run ${runId} does not wait for an answer. Its status is ${saved.status}.`);
	const run = await workflow().createRun({ runId });
	return outcome(runId, await run.resume({ step: ['pass', 'ask-user'], resumeData: { answer, decision } } as never));
}

export async function listRuns(): Promise<{ runId: string; status: string; createdAt: Date }[]> {
	const { runs } = await workflow().listWorkflowRuns({ perPage: 20, page: 0 });
	return runs.map(({ runId, snapshot, createdAt }) => ({ runId, status: typeof snapshot === 'string' ? JSON.parse(snapshot).status : snapshot.status, createdAt }));
}

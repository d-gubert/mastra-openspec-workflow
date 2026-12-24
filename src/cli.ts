import { readFile } from 'node:fs/promises';
import { answerRun, close, listRuns, type Outcome, startRun } from './run.js';
import { CheckDecision } from './schemas.js';
import { Settings } from './workflow.js';

const USAGE = `Usage:
  npm run workflow -- start <settings.json>     start a run, or continue after the last approved batch
  npm run workflow -- answer <run-id> "<text>"  answer the question of a waiting run
  npm run workflow -- answer <run-id> "<reason>" --decision <decision>
                                                decide on a check that the reviewer cannot do
  npm run workflow -- list                      show the last runs

Decisions on a check that the reviewer cannot do. The reason can be empty:
  waive    skip the check
  gap      skip the check and document a gap
  project  skip the check and add a project task
  run      the reviewer tries the check again

Warning: do not write a secret in an answer. Each answer goes into answers.json in the change folder, and the store repository keeps it.`;

function show(outcome: Outcome): number {
	if (outcome.status === 'done') console.log(`\nDone: ${outcome.result.batches} approved batches. Report: ${outcome.result.report}\nBranch: ${outcome.result.branch}. Worktree: ${outcome.result.worktree ?? 'removed'}`);
	if (outcome.status === 'waiting') console.log(`\nThe run waits for you.\n\n${outcome.question}\n\nAnswer with: npm run workflow -- answer ${outcome.runId} "<text>"`);
	if (outcome.status === 'failed') console.error(`\nThe run failed: ${outcome.error}`);
	return { done: 0, failed: 1, waiting: 2 }[outcome.status];
}

const args = process.argv.slice(2);
// Not `parseArgs`: an answer can start with a dash.
const flag = args.indexOf('--decision');
const decision = flag < 0 ? undefined : CheckDecision.safeParse(args.splice(flag, 2)[1]);
const [command, first, second] = args;
let code = 1;
try {
	if (command === 'start' && first) code = show(await startRun(Settings.parse(JSON.parse(await readFile(first, 'utf8')))));
	else if (command === 'answer' && first && (second || decision?.success) && decision?.success !== false) code = show(await answerRun(first, second ?? '', decision?.data));
	else if (command === 'list') {
		for (const run of await listRuns()) console.log(`${run.runId}  ${run.status}  ${new Date(run.createdAt).toISOString()}`);
		code = 0;
	} else console.error(USAGE);
} catch (error) {
	console.error(error instanceof Error ? error.message : error);
}
await close().catch((error) => console.error('The last traces and metrics are not saved:', error));
process.exit(code);

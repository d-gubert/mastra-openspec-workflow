import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { startRun } from '../run.js';
import { expectedBatch } from '../tasks.js';
import { agents } from '../workflow.js';

// A run that hangs in its first turn, for a test that kills it. The dummy agent is the program of the second argument, and no model runs.
const [settings, claude] = process.argv.slice(2);
agents.pickBatch = async (_turn, sections) => ({ ...expectedBatch(sections)!, gaps: [] });
agents.implement = async ({ codePath }) => {
	writeFileSync(join(codePath, 'half.txt'), 'x');
	// The time limit ends the dummy agent if the test fails before it can stop it.
	const agent = spawn(claude!, ['-e', 'setTimeout(() => {}, 60_000)'], { cwd: codePath, stdio: 'ignore' });
	await new Promise((done) => agent.once('spawn', done));
	console.log(`dummy agent ${agent.pid}`);
	return new Promise(() => {});
};
await startRun(JSON.parse(readFileSync(settings!, 'utf8')));

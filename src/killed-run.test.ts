import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { setup, startRun } from './testing/scripted.js';

test('a new start after a killed run waits for its agent, then for a clean worktree, and then works', async () => {
	const { sample, settings } = setup({});
	const again = async () => JSON.stringify(await startRun({ ...settings, checkpoints: [1] }));
	const file = join(sample.root, 'settings.json');
	writeFileSync(file, JSON.stringify(settings));
	// The workflow finds an agent by the name of its process.
	const claude = join(sample.root, 'claude');
	symlinkSync(process.execPath, claude);
	const run = spawn(process.execPath, ['--import', 'tsx', 'src/testing/hanging-run.ts', file, claude], { env: { ...process.env, OPENSPEC_WORKFLOW_DATA: join(sample.root, 'db') } });
	const exited = new Promise((done) => run.once('exit', done));
	let output = '';
	for (const stream of [run.stdout, run.stderr]) stream.on('data', (chunk) => (output += chunk));
	let agent: number | undefined;
	try {
		for (let wait = 0; !agent; wait++) {
			assert.ok(wait < 300 && run.exitCode === null, output);
			await sleep(100);
			agent = Number(/dummy agent (\d+)/.exec(output)?.[1]) || undefined;
		}
		assert.match(await again(), /Another run works in the worktree/);
		run.kill('SIGKILL');
		await exited;
		assert.match(await again(), new RegExp(`An agent of a stopped run still works .* process ${agent}`));
		process.kill(agent, 'SIGKILL');
		for (let wait = 0; isAlive(agent); wait++) {
			assert.ok(wait < 100, 'the dummy agent did not stop');
			await sleep(50);
		}
		assert.match(await again(), /The worktree has uncommitted work/);
		sample.git(sample.codePath, 'clean', '-fdq');
		assert.match(await again(), /Checkpoint: section 1/);
		assert.equal(sample.git(sample.repoPath, 'worktree', 'list').trim().split('\n').length, 2);
	} finally {
		run.kill('SIGKILL');
		if (agent && isAlive(agent)) process.kill(agent, 'SIGKILL');
	}
});

function isAlive(pid: number) {
	try {
		return process.kill(pid, 0);
	} catch {
		return false;
	}
}

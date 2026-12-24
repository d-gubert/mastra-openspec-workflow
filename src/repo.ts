import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { promisify } from 'node:util';
import { cleanEnv } from './env.js';

const run = promisify(execFile);

export async function git(cwd: string, args: string[], env?: Record<string, string>): Promise<string> {
	try {
		const { stdout } = await run('git', args, { cwd, env: { ...cleanEnv(), ...env }, maxBuffer: 256 * 1024 * 1024 });
		return stdout.trimEnd();
	} catch (error) {
		const { stderr, stdout } = error as { stderr?: string; stdout?: string };
		throw new Error(`git ${args[0]} failed in ${cwd}: ${(stderr || stdout || String(error)).trim()}`);
	}
}

/** The tree that a commit of the whole folder would have. A private index keeps the real one as it is. */
export async function workingTree(repo: string): Promise<string> {
	const folder = await mkdtemp(join(tmpdir(), 'openspec-index-'));
	try {
		const env = { GIT_INDEX_FILE: join(folder, 'index') };
		await git(repo, ['read-tree', 'HEAD'], env);
		await git(repo, ['add', '-A'], env);
		return await git(repo, ['write-tree'], env);
	} finally {
		await rm(folder, { recursive: true, force: true });
	}
}

export async function changedFiles(repo: string, base: string): Promise<string[]> {
	const names = await git(repo, ['diff', '--name-only', '-z', base, await workingTree(repo)]);
	return names.split('\0').filter(Boolean);
}

/** The documents of the change, without `runs/`, which only the workflow writes. */
export async function readDocuments(changeDir: string): Promise<Record<string, string>> {
	const documents: Record<string, string> = {};
	for (const entry of await readdir(changeDir, { recursive: true, withFileTypes: true })) {
		const file = join(entry.parentPath, entry.name);
		const name = relative(changeDir, file);
		if (entry.isFile() && !name.startsWith('runs/')) documents[name] = await readFile(file, 'utf8');
	}
	return documents;
}

export function hash(documents: Record<string, string>): string {
	return createHash('sha256').update(JSON.stringify(Object.entries(documents).sort())).digest('hex');
}

export type CommandResult = { command: string; exitCode: number | null; output: string };

/** Runs one shell command. The exit code decides. The end of the output is enough to find an error. */
export function runCommand(command: string, cwd: string, timeoutMinutes: number): Promise<CommandResult> {
	return new Promise((resolve) => {
		let output = '';
		// A group of its own, so that a timeout also stops the processes that the command started.
		const child = spawn(command, { cwd, env: cleanEnv(), shell: '/bin/bash', detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
		const keep = (chunk: Buffer) => (output = (output + chunk.toString()).slice(-12_000));
		child.stdout.on('data', keep);
		child.stderr.on('data', keep);
		const timer = setTimeout(() => {
			output += `\nStopped after ${timeoutMinutes} minutes.`;
			if (child.pid) process.kill(-child.pid, 'SIGKILL');
		}, timeoutMinutes * 60_000);
		child.on('error', (error) => (output += `\n${error.message}`));
		child.on('close', (exitCode) => {
			clearTimeout(timer);
			resolve({ command, exitCode, output });
		});
	});
}

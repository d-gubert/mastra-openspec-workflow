import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative } from 'node:path';
import { promisify } from 'node:util';
import { cleanEnv } from './env.js';
import { git, runCommand } from './repo.js';

const run = promisify(execFile);

export type WorktreeSettings = {
	change: string;
	repoPath: string;
	branch?: string;
	base?: string;
	worktreePath?: string;
	setupCommands?: string[];
	testTimeoutMinutes: number;
};

export const branchOf = ({ change, branch }: Pick<WorktreeSettings, 'change' | 'branch'>) => branch ?? `openspec/${change}`;

const succeeds = (cwd: string, args: string[]) => git(cwd, args).then(() => true, () => false);

async function listWorktrees(repo: string): Promise<{ path: string; branch: string | null }[]> {
	const records = (await git(repo, ['worktree', 'list', '--porcelain', '-z'])).split('\0\0').filter(Boolean);
	return records.map((record) => {
		const field = (name: string) => record.split('\0').find((line) => line.startsWith(`${name} `))?.slice(name.length + 1);
		return { path: field('worktree')!, branch: field('branch')?.replace('refs/heads/', '') ?? null };
	});
}

/** The main folder of the repository. Every folder of one repository gives the same answer. */
async function mainFolder(repoPath: string): Promise<string> {
	if (!isAbsolute(repoPath)) throw new Error('repoPath must be an absolute path');
	if (!existsSync(repoPath)) throw new Error(`repoPath does not exist: ${repoPath}`);
	const [gitDir, commonDir] = (await git(repoPath, ['rev-parse', '--path-format=absolute', '--git-dir', '--git-common-dir'])).split('\n');
	if (gitDir !== commonDir) return realpath((await listWorktrees(repoPath))[0]!.path);
	const bare = (await git(repoPath, ['rev-parse', '--is-bare-repository'])) === 'true';
	return realpath(bare ? commonDir! : await git(repoPath, ['rev-parse', '--show-toplevel']));
}

/** Git knows which folder has the branch, so the search works after a move and from every process. */
export async function findWorktree(settings: WorktreeSettings): Promise<string | null> {
	const main = await mainFolder(settings.repoPath);
	const branch = branchOf(settings);
	const found = (await listWorktrees(main)).find((entry) => entry.branch === branch && existsSync(entry.path));
	if (!found) return null;
	const path = await realpath(found.path);
	if (path === main) throw new Error(`The branch ${branch} is checked out in your repository ${main}. Switch that folder to another branch, or set "branch".`);
	return path;
}

async function createWorktree(settings: WorktreeSettings, approvedCommit: string | null): Promise<string> {
	const main = await mainFolder(settings.repoPath);
	const branch = branchOf(settings);
	const path = settings.worktreePath ?? join(dirname(main), `${basename(main, '.git')}-worktrees`, settings.change);
	if (!isAbsolute(path)) throw new Error('worktreePath must be an absolute path');
	const inside = relative(main, path);
	if (!inside.startsWith('..') && !(await succeeds(main, ['check-ignore', '-q', inside]))) throw new Error(`worktreePath is inside your repository, and git does not ignore it: ${path}`);

	// Checked before git runs, because git creates the branch first and leaves it there when the folder is in the way.
	if (existsSync(path) && (await readdir(path)).length > 0) throw new Error(`The folder for the worktree already exists and has files: ${path}. Move it, or set "worktreePath".`);
	// The folder of an earlier worktree is gone. This removes only its record. Git refuses if you locked it.
	for (const stale of await listWorktrees(main)) if (stale.branch === branch) await git(main, ['worktree', 'remove', stale.path]);

	if (await succeeds(main, ['show-ref', '--verify', '--quiet', `refs/heads/${branch}`])) {
		console.log(`worktree: ${path}, existing branch ${branch}`);
		await git(main, ['worktree', 'add', path, branch]);
		return realpath(path);
	}

	const remote = await git(main, ['symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD']).catch(() => null);
	const base = settings.base ?? (remote && (await succeeds(main, ['rev-parse', '--verify', '--quiet', `${remote}^{commit}`])) ? remote : 'HEAD');
	const commit = await git(main, ['rev-parse', '--verify', '--end-of-options', `${base}^{commit}`]).catch(() => {
		throw new Error(`The base "${base}" is not a commit of ${main}`);
	});
	if (approvedCommit && !(await succeeds(main, ['merge-base', '--is-ancestor', approvedCommit, commit]))) {
		throw new Error(`The branch ${branch} does not exist, and the base "${base}" does not contain the approved commit ${approvedCommit.slice(0, 10)} of this change. Create the branch from the commit that has the approved work, then start again.`);
	}
	console.log(`worktree: ${path}, new branch ${branch} from ${base} (${commit.slice(0, 10)})`);
	await git(main, ['worktree', 'add', '--no-track', '-b', branch, path, commit]);
	return realpath(path);
}

/** The lockfile names the package manager. Each command installs exactly the locked versions. */
export async function defaultSetup(folder: string): Promise<string[]> {
	const has = (name: string) => existsSync(join(folder, name));
	if (has('yarn.lock')) {
		const manager = has('package.json') ? JSON.parse(await readFile(join(folder, 'package.json'), 'utf8')).packageManager : undefined;
		const classic = manager ? /^yarn@1\./.test(manager) : !has('.yarnrc.yml');
		return [`yarn install ${classic ? '--frozen-lockfile' : '--immutable'}`];
	}
	if (has('pnpm-lock.yaml')) return ['pnpm install --frozen-lockfile'];
	if (has('package-lock.json') || has('npm-shrinkwrap.json')) return ['npm ci'];
	if (has('bun.lock') || has('bun.lockb')) return ['bun install --frozen-lockfile'];
	return [];
}

const requireClean = async (path: string, advice: string) => {
	const status = await git(path, ['status', '--porcelain']);
	if (status) throw new Error(`The worktree has uncommitted work: ${path}. ${advice}\n${status.slice(0, 1000)}`);
};

// These files are in the git folder of this worktree, so they go away with the worktree and git never sees them.
const privateFile = async (path: string, name: string) => join(await git(path, ['rev-parse', '--absolute-git-dir']), name);
const lockFile = (path: string) => privateFile(path, 'openspec-run.json');

function isAlive(pid: number): boolean {
	try {
		process.kill(pid, 0);
		return true;
	} catch (error) {
		return (error as NodeJS.ErrnoException).code === 'EPERM';
	}
}

/** After a hard kill of the workflow, its agent finishes the turn alone and still writes files. Such a process has the parent 1. */
async function orphanedAgents(path: string): Promise<number[]> {
	const { stdout } = await run('ps', ['-axo', 'pid=,ppid=,comm='], { env: cleanEnv() });
	const orphans = stdout.split('\n').flatMap((line) => {
		const [, pid, parent, command] = /^\s*(\d+)\s+(\d+)\s+(.*?)\s*$/.exec(line) ?? [];
		return parent === '1' && basename(command!) === 'claude' ? [Number(pid)] : [];
	});
	const folders = await Promise.all(orphans.map((pid) => run('lsof', ['-a', '-p', String(pid), '-d', 'cwd', '-Fn'], { env: cleanEnv() }).then((result) => result.stdout, () => '')));
	return orphans.filter((_, index) => folders[index]!.split('\n').includes(`n${path}`));
}

/** Only one run works in a worktree at a time. A run that waits for an answer holds no lock, and a dead process loses it. */
export async function lockWorktree(path: string, owner: string): Promise<void> {
	const file = await lockFile(path);
	for (let attempt = 1; ; attempt++) {
		try {
			await writeFile(file, JSON.stringify({ owner, pid: process.pid }), { flag: 'wx' });
			const agents = await orphanedAgents(path);
			if (agents.length === 0) return;
			await rm(file, { force: true });
			throw new Error(`An agent of a stopped run still works in the worktree ${path}, in the process ${agents.join(', ')}. Wait until it stops, or stop it.`);
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
		}
		const holder = JSON.parse((await readFile(file, 'utf8').catch(() => '')) || 'null') as { owner: string; pid: number } | null;
		if (holder?.owner === owner && holder.pid === process.pid) return;
		if ((holder && isAlive(holder.pid)) || attempt === 3) throw new Error(`Another run works in the worktree ${path}, in the process ${holder?.pid ?? 'unknown'}. Wait until it stops. If no run is active, delete ${file}.`);
		if (holder) await rm(file, { force: true });
	}
}

export async function unlockWorktree(path: string, owner: string): Promise<void> {
	if (!existsSync(path)) return;
	const file = await lockFile(path);
	const holder = await readFile(file, 'utf8').catch(() => null);
	if (holder && JSON.parse(holder).owner === owner) await rm(file, { force: true });
}

/** Finds the worktree of the change or creates it, locks it for this run, and installs the dependencies once. */
export async function prepareWorktree(settings: WorktreeSettings, approvedCommit: string | null, owner: string): Promise<string> {
	const path = (await findWorktree(settings)) ?? (await createWorktree(settings, approvedCommit));
	await lockWorktree(path, owner);
	try {
		await makeReady(path, settings);
		return path;
	} catch (error) {
		await unlockWorktree(path, owner);
		throw error;
	}
}

async function makeReady(path: string, settings: WorktreeSettings): Promise<void> {
	// Each commit must hold only the work of its batch.
	await requireClean(path, 'If a run waits, answer it. If a run crashed, commit the work or remove it, and start again.');

	const commands = settings.setupCommands ?? (await defaultSetup(path));
	const mark = await privateFile(path, 'openspec-setup.json');
	const wanted = JSON.stringify(commands);
	if ((await readFile(mark, 'utf8').catch(() => null)) === wanted) return;
	for (const command of commands) {
		console.log(`setup: ${command}`);
		const { exitCode, output } = await runCommand(command, path, settings.testTimeoutMinutes);
		if (exitCode !== 0) throw new Error(`The setup command \`${command}\` failed in ${path} with exit code ${exitCode}:\n${output.slice(-2000)}`);
	}
	await requireClean(path, 'The setup commands made these changes. Ignore these files in git, or change "setupCommands".');
	await writeFile(mark, wanted);
}

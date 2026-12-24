import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { defaultSetup, lockWorktree, prepareWorktree as prepare, unlockWorktree, type WorktreeSettings } from './worktree.js';

const root = realpathSync(mkdtempSync(join(tmpdir(), 'openspec-worktree-')));
after(() => rmSync(root, { recursive: true, force: true }));
const prepareWorktree = (settings: WorktreeSettings, approved: string | null) => prepare(settings, approved, 'this run');
const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe' }).trim();

function repository(name: string, files: Record<string, string> = { 'a.txt': 'one\n' }) {
	const repo = join(root, name, 'app');
	mkdirSync(join(repo, 'sub'), { recursive: true });
	git(repo, 'init', '-qb', 'main');
	for (const [file, content] of Object.entries(files)) writeFileSync(join(repo, file), content);
	git(repo, 'add', '-A');
	git(repo, 'commit', '-qm', 'Start');
	return { repo, settings: { change: 'greet', repoPath: repo, testTimeoutMinutes: 1 }, expected: join(root, name, 'app-worktrees', 'greet') };
}

test('uncommitted work in the source repository stays as it is', async () => {
	const { repo, settings, expected } = repository('dirty', { 'a.txt': 'one\n', 'b.txt': 'one\n' });
	writeFileSync(join(repo, 'a.txt'), 'staged\n');
	git(repo, 'add', 'a.txt');
	appendFileSync(join(repo, 'a.txt'), 'and not staged\n');
	rmSync(join(repo, 'b.txt'));
	writeFileSync(join(repo, 'new.txt'), 'untracked\n');
	const state = () => [git(repo, 'status', '--porcelain=v2', '--branch', '-uall'), git(repo, 'diff'), git(repo, 'diff', '--cached'), git(repo, 'stash', 'list'), readFileSync(join(repo, 'new.txt'), 'utf8')];
	const before = state();
	assert.equal(await prepareWorktree(settings, null), expected);
	assert.deepEqual(state(), before);
	assert.equal(git(expected, 'status', '--porcelain'), '');
	assert.equal(readFileSync(join(expected, 'a.txt'), 'utf8'), 'one\n');
	assert.equal(existsSync(join(expected, 'new.txt')), false);
	assert.equal(git(expected, 'branch', '--show-current'), 'openspec/greet');
});

test('the base is the default branch of origin, or HEAD without an origin, or the setting', async () => {
	const { repo } = repository('origin');
	const clone = join(root, 'origin', 'clone');
	git(root, 'clone', '-q', repo, clone);
	const main = git(clone, 'rev-parse', 'HEAD');
	git(clone, 'switch', '-qc', 'my-feature');
	git(clone, 'commit', '-q', '--allow-empty', '-m', 'Feature');
	const settings = { change: 'greet', repoPath: clone, testTimeoutMinutes: 1 };
	const path = await prepareWorktree(settings, null);
	assert.equal(git(path, 'rev-parse', 'HEAD'), main);
	assert.throws(() => git(path, 'rev-parse', '--verify', '@{upstream}'));
	const own = await prepareWorktree({ ...settings, base: 'my-feature', branch: 'work/own', worktreePath: join(root, 'origin', 'my place') }, null);
	assert.equal(own, join(root, 'origin', 'my place'));
	assert.equal(git(own, 'log', '-1', '--format=%s'), 'Feature');
	assert.equal(git(own, 'branch', '--show-current'), 'work/own');

	const local = repository('local');
	git(local.repo, 'switch', '-qc', 'other');
	git(local.repo, 'commit', '-q', '--allow-empty', '-m', 'Other');
	assert.equal(git(await prepareWorktree(local.settings, null), 'log', '-1', '--format=%s'), 'Other');
});

test('the same worktree is found again, also after a move, and a deleted one comes back with its commits', async () => {
	const { repo, settings, expected } = repository('again');
	assert.equal(await prepareWorktree(settings, null), expected);
	git(expected, 'commit', '-q', '--allow-empty', '-m', 'Approved');
	assert.equal(await prepareWorktree({ ...settings, repoPath: join(repo, 'sub'), base: 'main' }, null), expected);
	assert.equal(await prepareWorktree({ ...settings, repoPath: expected }, null), expected);

	const moved = join(root, 'again', 'moved');
	git(repo, 'worktree', 'move', expected, moved);
	assert.equal(await prepareWorktree(settings, null), moved);

	rmSync(moved, { recursive: true });
	assert.equal(await prepareWorktree(settings, null), expected);
	assert.equal(git(expected, 'log', '-1', '--format=%s'), 'Approved');
	rmSync(expected, { recursive: true });
	assert.equal(await prepareWorktree(settings, null), expected);
	assert.equal(git(repo, 'worktree', 'list').split('\n').filter((line) => line.includes('[openspec/greet]')).length, 1);
});

test('a bare repository works', async () => {
	const { repo } = repository('bare');
	const bare = join(root, 'bare', 'app.git');
	git(root, 'clone', '-q', '--bare', repo, bare);
	assert.equal(await prepareWorktree({ change: 'greet', repoPath: bare, testTimeoutMinutes: 1 }, null), join(root, 'bare', 'app-worktrees', 'greet'));
});

test('unsafe cases stop with a clear message and create nothing', async () => {
	const { repo, settings, expected } = repository('unsafe');
	const lost = '1234567890123456789012345678901234567890';
	await assert.rejects(prepareWorktree({ ...settings, repoPath: './app' }, null), /absolute path/);
	await assert.rejects(prepareWorktree({ ...settings, repoPath: join(root, 'nothing') }, null), /does not exist/);
	await assert.rejects(prepareWorktree({ ...settings, repoPath: root }, null), /not a git repository/);
	await assert.rejects(prepareWorktree({ ...settings, branch: 'main' }, null), /checked out in your repository/);
	await assert.rejects(prepareWorktree({ ...settings, base: 'nope' }, null), /"nope" is not a commit/);
	await assert.rejects(prepareWorktree({ ...settings, worktreePath: join(repo, 'inside') }, null), /inside your repository/);
	await assert.rejects(prepareWorktree(settings, lost), /does not contain the approved commit 1234567890/);
	mkdirSync(expected, { recursive: true });
	writeFileSync(join(expected, 'mine.txt'), 'x');
	await assert.rejects(prepareWorktree(settings, null), /already exists and has files/);
	assert.equal(readFileSync(join(expected, 'mine.txt'), 'utf8'), 'x');
	assert.equal(git(repo, 'branch', '--format=%(refname:short)'), 'main');

	rmSync(expected, { recursive: true });
	await prepareWorktree(settings, null);
	writeFileSync(join(expected, 'half.txt'), 'x');
	await assert.rejects(prepareWorktree(settings, null), /uncommitted work/);
	assert.ok(existsSync(join(expected, 'half.txt')));
});

test('the lockfile gives the setup command', async () => {
	const cases: [Record<string, string>, string[]][] = [
		[{ 'package-lock.json': '{}' }, ['npm ci']],
		[{ 'pnpm-lock.yaml': '' }, ['pnpm install --frozen-lockfile']],
		[{ 'yarn.lock': '' }, ['yarn install --frozen-lockfile']],
		[{ 'yarn.lock': '', '.yarnrc.yml': '' }, ['yarn install --immutable']],
		[{ 'yarn.lock': '', 'package.json': '{"packageManager":"yarn@4.9.2"}' }, ['yarn install --immutable']],
		[{ 'bun.lock': '' }, ['bun install --frozen-lockfile']],
		[{ 'go.mod': '' }, []],
	];
	for (const [index, [files, expected]] of cases.entries()) {
		const folder = join(root, `lock-${index}`);
		mkdirSync(folder);
		for (const [name, content] of Object.entries(files)) writeFileSync(join(folder, name), content);
		assert.deepEqual(await defaultSetup(folder), expected);
	}
});

test('the setup installs real dependencies, runs once, and runs again after a failure or in a new worktree', async () => {
	const dependency = join(root, 'dependency');
	mkdirSync(dependency);
	writeFileSync(join(dependency, 'package.json'), '{"name":"dependency","version":"1.0.0","main":"i.js"}');
	writeFileSync(join(dependency, 'i.js'), 'module.exports = 42;');
	const tarball = join(root, execFileSync('npm', ['pack', dependency, '--silent'], { cwd: root, encoding: 'utf8' }).trim());
	const { repo, settings, expected } = repository('setup', { 'package.json': JSON.stringify({ name: 'app', version: '1.0.0', dependencies: { dependency: `file:${tarball}` } }), '.gitignore': 'node_modules\n' });
	execFileSync('npm', ['install', '--package-lock-only', '--silent'], { cwd: repo });
	git(repo, 'add', '-A');
	git(repo, 'commit', '-qm', 'Lock');
	await prepareWorktree(settings, null);
	assert.equal(execFileSync('node', ['-p', 'require("dependency")'], { cwd: expected, encoding: 'utf8' }).trim(), '42');
	assert.equal(existsSync(join(repo, 'node_modules')), false);

	const count = join(root, 'count');
	const counted = { ...settings, setupCommands: [`echo x >> '${count}'`, `test -e '${root}/ready'`] };
	const runs = () => readFileSync(count, 'utf8').trim().split('\n').length;
	await assert.rejects(prepareWorktree(counted, null), /setup command .* failed/);
	writeFileSync(join(root, 'ready'), '');
	await prepareWorktree(counted, null);
	await prepareWorktree(counted, null);
	assert.equal(runs(), 2);
	rmSync(expected, { recursive: true });
	await prepareWorktree(counted, null);
	assert.equal(runs(), 3);
	await assert.rejects(prepareWorktree({ ...settings, setupCommands: ['echo x > made.txt'] }, null), /setup commands made these changes[^]*made\.txt/);
});

test('only one live run holds the worktree', async () => {
	const { settings, expected } = repository('lock');
	await prepareWorktree(settings, null);
	await lockWorktree(expected, 'this run');
	await assert.rejects(prepare(settings, null, 'other run'), new RegExp(`Another run works in the worktree .* process ${process.pid}`));
	await unlockWorktree(expected, 'other run');
	await assert.rejects(lockWorktree(expected, 'other run'), /Another run/);
	await unlockWorktree(expected, 'this run');
	await lockWorktree(expected, 'other run');

	// A dead process loses the lock.
	const file = join(git(expected, 'rev-parse', '--absolute-git-dir'), 'openspec-run.json');
	const child = spawn('true');
	await new Promise((done) => child.on('close', done));
	writeFileSync(file, JSON.stringify({ owner: 'dead run', pid: child.pid }));
	await prepareWorktree(settings, null);
	assert.equal(JSON.parse(readFileSync(file, 'utf8')).owner, 'this run');
	assert.equal(git(expected, 'status', '--porcelain'), '');
});

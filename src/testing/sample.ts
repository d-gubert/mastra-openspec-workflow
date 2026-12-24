import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

/** A throwaway code repository and a throwaway store. The store registry is private, so yours does not change. */
export function makeSample(files: Record<string, string> = {}) {
	const root = realpathSync(mkdtempSync(join(tmpdir(), 'openspec-sample-')));
	const repoPath = join(root, 'code');
	const change = 'greet';
	const codePath = join(root, 'code-worktrees', change);
	const storeRoot = join(root, 'store');
	const changeDir = join(storeRoot, 'openspec', 'changes', change);
	const env = { ...process.env, XDG_DATA_HOME: join(root, 'data') };
	const run = (cwd: string, command: string, ...args: string[]) => execFileSync(command, args, { cwd, env, encoding: 'utf8', stdio: 'pipe' });

	run(root, 'openspec', 'store', 'setup', 'sample', '--path', storeRoot, '--json');
	cpSync(new URL('../fixtures/sample-change', import.meta.url).pathname, changeDir, { recursive: true });
	run(storeRoot, 'git', 'add', '-A');
	run(storeRoot, 'git', 'commit', '-qm', 'Add change greet');

	const all = { 'package.json': '{\n  "name": "greet",\n  "version": "1.0.0",\n  "type": "module",\n  "scripts": { "test": "node --test" }\n}\n', '.gitignore': 'node_modules/\n', ...files };
	mkdirSync(repoPath);
	run(repoPath, 'git', 'init', '-qb', 'main');
	for (const [name, content] of Object.entries(all)) {
		mkdirSync(dirname(join(repoPath, name)), { recursive: true });
		writeFileSync(join(repoPath, name), content);
	}
	run(repoPath, 'git', 'add', '-A');
	run(repoPath, 'git', 'commit', '-qm', 'Start');
	// `codePath` is where the workflow puts its worktree.
	return { root, repoPath, codePath, storeRoot, changeDir, change, store: 'sample', dataHome: env.XDG_DATA_HOME, git: (cwd: string, ...args: string[]) => run(cwd, 'git', ...args) };
}
export type Sample = ReturnType<typeof makeSample>;

/** The agents and the workflow read the registry from this process. All samples of one process share one registry folder. */
export function useSample(sample: Sample) {
	process.env.XDG_DATA_HOME = sample.dataHome;
}

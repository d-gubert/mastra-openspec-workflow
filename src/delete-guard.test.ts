import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { checkDelete, deleteGuard, type Guard } from './delete-guard.js';
import { sessionTmp } from './env.js';
import { optionsFor } from './roles.js';

const root = realpathSync(mkdtempSync(join(tmpdir(), 'openspec-guard-')));
after(() => rmSync(root, { recursive: true }));
const [worktree, tmp, foreign] = ['worktree', 'tmp', 'foreign'].map((name) => join(root, name)) as [string, string, string];
for (const folder of [join(worktree, 'src'), join(tmp, 'sub'), foreign]) mkdirSync(folder, { recursive: true });
writeFileSync(join(worktree, '.git'), 'gitdir: elsewhere\n');
symlinkSync(foreign, join(tmp, 'link'));

const guard = (allowed: string[]): Guard => ({ cwd: worktree, tmp, allowed, protectedPaths: [join(worktree, '.git')] });
const implementer = guard([tmp, worktree]);
const reviewer = guard([tmp]);
const roles = { implementer, reviewer };

type Case = [keyof typeof roles | 'both', 'runs' | 'denied', string];
const cases: Case[] = [
	// The scenarios of the spec.
	['both', 'runs', 'rm -rf "$TMPDIR/probe"'],
	['implementer', 'runs', 'rm src/old.ts'],
	['reviewer', 'denied', 'rm src/old.ts'],
	['both', 'denied', 'rm -f /tmp/wfr-*'],
	['both', 'denied', 'rm -rf "$TMPDIR/../other"'],
	['both', 'denied', 'rm "$TMPDIR/link/file"'],
	['both', 'denied', 'rm $TMPDIR/*/file'],
	['both', 'denied', 'rm "$TMPDIR/link/"'],
	['both', 'runs', 'rm "$TMPDIR/link"'],
	['both', 'denied', 'rm -rf "$SOME_FOLDER"'],
	['implementer', 'denied', 'rm .git'],
	['implementer', 'denied', 'rm .GIT'],
	['both', 'runs', 'docker run --rm image'],
	// Paths.
	['both', 'runs', 'rm -rf ${TMPDIR}/a "$TMPDIR"/*'],
	['both', 'denied', 'rm -rf "$TMPDIR"'],
	['implementer', 'denied', 'rm -rf .'],
	['implementer', 'denied', `rm -rf ${worktree}`],
	['implementer', 'runs', 'rm -rf * src/*.js'],
	['implementer', 'denied', 'rm -rf .*'],
	['implementer', 'denied', 'rm -rf .g?t'],
	['implementer', 'denied', 'shopt -s dotglob; rm -rf *'],
	['both', 'denied', 'rm -rf "$TMPDIR"/*/../x'],
	['both', 'denied', 'rm ~/notes.txt'],
	['both', 'denied', 'rm -rf $(mktemp -d)'],
	['both', 'denied', 'rm `cat list`'],
	['both', 'denied', 'rm {/etc/hosts,x}'],
	['implementer', 'runs', 'rm src/{a,b}.ts'],
	['both', 'denied', 'TMPDIR=/; rm -rf "$TMPDIR/etc"'],
	['both', 'denied', `rmdir -p ${tmp}/sub`],
	['both', 'runs', `unlink ${tmp}/file`],
	['both', 'denied', `unlink ${foreign}/file`],
	// The command position.
	['both', 'denied', `ls && sudo rm -rf ${foreign}`],
	['both', 'denied', `true | env A=1 /bin/rm ${foreign}/file`],
	['both', 'denied', `A=1 command rm ${foreign}/file`],
	['both', 'denied', `if true; then \\rm ${foreign}/file; fi`],
	['both', 'denied', `echo "$(rm ${foreign}/file)"`],
	['both', 'runs', `command -v rm`],
	['both', 'runs', 'rm -f "$TMPDIR/a" 2>/dev/null >> log 2>&1'],
	// Quoted text, comments and heredocs are not commands.
	['both', 'runs', `echo "rm -rf ${foreign}; rm x" 'a && rm y'`],
	['both', 'runs', `git commit -m "remove: rm ${foreign}" # ; rm ${foreign}`],
	['both', 'runs', `cat > "$TMPDIR/s.sh" <<'EOF'\nrm -rf ${foreign}\nEOF\necho done`],
	['both', 'denied', `bash <<'EOF'\nrm -rf ${foreign}\nEOF`],
	// cd.
	['reviewer', 'runs', 'cd "$TMPDIR" && rm -rf sub'],
	['reviewer', 'runs', 'mkdir "$TMPDIR/new" && cd "$TMPDIR/new" && rm a'],
	['reviewer', 'denied', 'cd "$TMPDIR/missing"; rm -rf src'],
	['reviewer', 'denied', 'cd "$TMPDIR/missing" || rm -rf src'],
	['reviewer', 'denied', '(cd "$TMPDIR"); rm -rf src'],
	['reviewer', 'runs', '(cd "$TMPDIR" && rm -rf sub)'],
	['implementer', 'denied', `cd ${foreign} && rm file`],
	['implementer', 'denied', 'cd "$UNKNOWN" && rm file'],
	['implementer', 'runs', 'cd src && rm old.ts'],
	['both', 'runs', 'cd "$TMPDIR" && rm "$PWD/a"'],
	['reviewer', 'denied', 'rm "$PWD/a"'],
	['implementer', 'denied', 'cd src && rm ../.git'],
	// bash -c and sh -c.
	['both', 'denied', `bash -c 'rm -rf ${foreign}'`],
	['both', 'denied', `sh -ec "cd ${foreign} && rm file"`],
	['both', 'runs', `bash -c 'rm -rf "$TMPDIR/probe"'`],
	['both', 'runs', `bash -c "echo 'rm x'"`],
	// find.
	['both', 'runs', 'find "$TMPDIR" -mindepth 1 -delete'],
	['both', 'denied', 'find "$TMPDIR" -delete'],
	['both', 'runs', 'find "$TMPDIR/sub" -type f -exec rm {} \\;'],
	['both', 'denied', `find ${foreign} -name '*.log' -delete`],
	['both', 'denied', `find "$TMPDIR" ${foreign} -exec rm -rf {} +`],
	['reviewer', 'denied', 'find . -name "*.orig" -exec rm {} \\;'],
	['implementer', 'runs', "find . -name '*.orig' -delete"],
	['implementer', 'denied', 'find . -delete'],
	['implementer', 'denied', 'find . -type f -exec rm -f {} +'],
	['implementer', 'denied', "find . -name '*' -delete"],
	['implementer', 'denied', "find . ! -name '*.ts' -delete"],
	['both', 'denied', 'find -L "$TMPDIR/sub" -delete'],
	['both', 'runs', `find ${foreign} -name '*.log'`],
	['both', 'denied', 'find -H "$TMPDIR/link" -type f -delete'],
	['both', 'denied', 'find -H "$TMPDIR/link" -type f -exec rm {} +'],
	['both', 'denied', 'find -EH "$TMPDIR/link" -type f -delete'],
	// A `cd` that possibly does not run, or does not stay.
	['reviewer', 'denied', '[ -d nope ] && cd "$TMPDIR"\nrm -rf src'],
	['reviewer', 'denied', 'if false; then cd "$TMPDIR"; fi; rm -rf src'],
	['reviewer', 'denied', 'false && cd "$TMPDIR"; rm -rf src'],
	['reviewer', 'denied', 'true || cd "$TMPDIR"; rm -rf src'],
	['reviewer', 'denied', 'cd "$TMPDIR" & rm -rf src'],
	['reviewer', 'denied', 'cd "$TMPDIR" | true; rm -rf src'],
	['reviewer', 'denied', 'true || cd "$TMPDIR" && rm -rf src'],
	['reviewer', 'denied', 'cd "$TMPDIR" && true & rm -rf src'],
	['reviewer', 'denied', 'cd "$TMPDIR" && (true) & rm -rf src'],
	['reviewer', 'denied', 'cd "$TMPDIR" && { true; } & rm -rf src'],
	['reviewer', 'denied', 'cd "$TMPDIR" && for i in 1; do true; done & rm -rf src'],
	['reviewer', 'denied', 'cd "$TMPDIR" && if true; then true; fi & rm -rf src'],
	['reviewer', 'denied', '(false) && cd "$TMPDIR"; rm -rf src'],
	['reviewer', 'denied', 'false && { true; cd "$TMPDIR"; }; rm -rf src'],
	['reviewer', 'denied', "false && eval 'cd \"$TMPDIR\"'; rm -rf src"],
	['reviewer', 'denied', 'for f in; do cd "$TMPDIR"; done; rm -rf src'],
	['reviewer', 'denied', 'case a in b) cd "$TMPDIR";; esac; rm -rf src'],
	['reviewer', 'denied', '! cd "$TMPDIR" && rm -rf src'],
	['reviewer', 'runs', 'true && cd "$TMPDIR" && rm -rf sub'],
	['reviewer', 'runs', 'if true; then cd "$TMPDIR" && rm -rf sub; fi'],
	['reviewer', 'runs', 'cd "$TMPDIR"; rm -rf sub'],
	// Other forms that hide a command.
	['reviewer', 'denied', "env -S 'rm -rf src'"],
	['reviewer', 'denied', "env -S'rm -rf' src"],
	['reviewer', 'denied', 'time -p rm -rf src'],
	['reviewer', 'denied', '(( a = 1 << 2 ))\nrm -rf src'],
	// git clean.
	['implementer', 'runs', 'git clean -fdx'],
	['reviewer', 'denied', 'git clean -fdx'],
	['reviewer', 'runs', 'git clean -n'],
	['reviewer', 'runs', 'cd "$TMPDIR" && git clean -fd'],
	['both', 'denied', `git -C ${foreign} clean -fd`],
	['reviewer', 'denied', 'git clean -fdx -enode_modules'],
	['reviewer', 'denied', 'git clean -fdx -e node_modules'],
	['reviewer', 'denied', 'git clean -fdx -e -n'],
	['reviewer', 'denied', 'git clean -fdxe -n'],
	['reviewer', 'denied', 'git clean -fdx --exclude -n'],
	['reviewer', 'denied', 'git clean -fdx --exclude=-n'],
	['reviewer', 'denied', 'git clean -fdx -- -n'],
	['reviewer', 'denied', 'git clean -n --no-dry-run -fd'],
	['reviewer', 'runs', 'git clean -fdn'],
	['reviewer', 'runs', 'git clean --dry-run -fd'],
	['reviewer', 'runs', 'git clean -fd -e node_modules -n'],
	// Loop variables, and other commands that run a command.
	['both', 'denied', 'for TMPDIR in /etc; do rm -rf "$TMPDIR/x"; done'],
	['both', 'denied', 'select TMPDIR in /etc; do rm -rf "$TMPDIR/x"; done'],
	['implementer', 'denied', 'builtin cd /etc && rm x'],
	['reviewer', 'denied', 'trap "rm -rf src" EXIT'],
	['reviewer', 'denied', "trap -- 'rm -rf src' EXIT"],
	['both', 'runs', `trap 'rm -rf "$TMPDIR/probe"' EXIT`],
	['implementer', 'denied', "trap 'rm x' EXIT; cd /etc"],
	['reviewer', 'denied', `cd "$TMPDIR" && trap 'rm -rf src' EXIT && cd ${worktree}`],
	['reviewer', 'denied', 'coproc rm src/a'],
	['reviewer', 'denied', 'coproc { rm src/a; }'],
	['reviewer', 'denied', 'coproc NAME { rm src/a; }'],
	['reviewer', 'denied', 'coproc cd "$TMPDIR"; rm -rf src'],
	// xargs.
	['both', 'denied', 'ls | xargs rm'],
	['both', 'denied', 'find "$TMPDIR" -type f -print0 | xargs -0 -n 1 rm -f'],
	['both', 'denied', `ls | xargs -I {} sh -c 'rm {}'`],
	['both', 'runs', 'ls | xargs grep rm'],
];

test('the guard permits or denies each command', () => {
	const wrong = cases.flatMap(([who, expected, command]) =>
		(who === 'both' ? (['implementer', 'reviewer'] as const) : [who])
			.filter((role) => (checkDelete(command, roles[role]) === null ? 'runs' : 'denied') !== expected)
			.map((role) => `${role}, expected ${expected}: ${command}`),
	);
	assert.deepEqual(wrong, []);
});

test('a denial names the permitted folders', () => {
	const reason = checkDelete('rm -rf "$SOME_FOLDER"', implementer)!;
	assert.ok(reason.includes(`${tmp}, ${worktree}`), reason);
});

const call = async (callback: ReturnType<typeof deleteGuard>, command: string, cwd = worktree) => {
	const input = { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command }, cwd } as never;
	return (await callback(input, undefined, { signal: new AbortController().signal })) as { hookSpecificOutput?: { permissionDecision: string; permissionDecisionReason: string } };
};

test('the implementer and the reviewer have the guard as a PreToolUse hook', async () => {
	for (const role of ['implementer', 'reviewer'] as const) {
		const sessionId = randomUUID();
		const [matcher] = optionsFor(role, { change: 'c', store: 's', codePath: worktree, changeDir: foreign, sessionId }).hooks!.PreToolUse!;
		assert.equal(matcher!.matcher, 'Bash');
		const callback = matcher!.hooks[0]!;
		assert.deepEqual(await call(callback, `rm "${sessionTmp(sessionId)}/a"`), {});
		assert.equal((await call(callback, 'rm src/old.ts')).hookSpecificOutput?.permissionDecision, role === 'reviewer' ? 'deny' : undefined);
		assert.equal((await call(callback, `rm ${foreign}/file`)).hookSpecificOutput?.permissionDecision, 'deny');
		assert.equal((await call(callback, 'rm .git')).hookSpecificOutput?.permissionDecision, 'deny');
	}
});

test('an error in the guard denies the command', async () => {
	const callback = deleteGuard(implementer, () => {
		throw new Error('broken guard');
	});
	const output = await call(callback, 'ls');
	assert.equal(output.hookSpecificOutput?.permissionDecision, 'deny');
	assert.match(output.hookSpecificOutput!.permissionDecisionReason, /broken guard/);
});

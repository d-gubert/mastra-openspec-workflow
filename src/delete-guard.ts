import { lstatSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import type { HookCallback } from '@anthropic-ai/claude-agent-sdk';

export type Guard = {
	/** The folder in which the command starts. */
	cwd: string;
	/** The value of `$TMPDIR`. */
	tmp: string;
	/** A delete can remove what these folders hold, but not the folders themselves. */
	allowed: string[];
	/** No delete can remove these paths. */
	protectedPaths: string[];
};

type Part = { text: string; quoted: boolean } | { variable: string } | { script: string };
type Word = Part[];
type Item = { words: Word[]; heredocs: string[]; next: string } | '(' | ')';
/** `dirs` has each folder that the next command can run in. null is an unknown folder. */
type State = { dirs: (string | null)[]; fallback: (string | null)[]; changed: Set<string> };
type Expanded = { value: string; pattern: string; unknown: boolean };

class Denial extends Error {}

const DELETES = new Set(['rm', 'rmdir', 'unlink']);
const SHELLS = new Set(['bash', 'sh']);
const KEYWORDS = new Set(['if', 'then', 'else', 'elif', 'while', 'until', 'do', '!', '{', '}', 'time']);
/** Commands that run the command in their arguments, with the options that take a value. */
const WRAPPERS: Record<string, string[]> = { sudo: ['-u', '-g', '-h', '-p', '-C', '-D'], env: ['-u', '-C'], command: [], builtin: [], coproc: [], exec: ['-a'], nohup: [] };
const XARGS_VALUES = ['-I', '-J', '-n', '-P', '-L', '-E', '-s', '-R', '-S', '-a', '-d'];
const ASSIGNMENT = /^([A-Za-z_]\w*)\+?=/;
const BRACES = /(?<!\\)\{([^{}]*(?:,|\.\.)[^{}]*)\}/;
const WILD = /(?<!\\)[*?[]/;

/** Splits a script into simple commands. It does not run or expand anything. */
function parse(script: string): Item[] {
	const items: Item[] = [];
	let words: Word[] = [];
	let heredocs: string[] = [];
	let pending: { end: string; tabs: boolean; into: string[] }[] = [];
	let word: Word | null = null;
	let redirect: '' | 'file' | 'heredoc' | 'tabs' = '';
	let at = 0;
	/** Up to this position the text is inside `(( ))`, where `<<` is a shift. */
	let arithmetic = 0;

	const add = (text: string, quoted: boolean) => {
		word ??= [];
		const last = word.at(-1);
		if (last && 'text' in last && last.quoted === quoted) last.text += text;
		else word.push({ text, quoted });
	};
	const endWord = () => {
		if (!word) return;
		if (redirect === '') words.push(word);
		else if (redirect !== 'file') pending.push({ end: word.map((part) => ('text' in part ? part.text : '')).join(''), tabs: redirect === 'tabs', into: heredocs });
		redirect = '';
		word = null;
	};
	const endCommand = (next: string) => {
		endWord();
		// An operator after `)` has no words, but it still joins the commands around it.
		const joins = ['&&', '||', '|', '&'].includes(next) || (items.at(-1) === ')' && next !== '(' && next !== ')');
		if (words.length > 0 || heredocs.length > 0 || joins) items.push({ words, heredocs, next });
		words = [];
		heredocs = [];
	};
	/** The text up to the `)` that closes the `(` before `at`. */
	const enclosed = () => {
		const start = at;
		let quote = '';
		for (let depth = 1; at < script.length; at++) {
			const c = script[at]!;
			if (c === '\\' && quote !== "'") at++;
			else if (quote) quote = c === quote ? '' : quote;
			else if (c === "'" || c === '"') quote = c;
			else if (c === '(') depth++;
			else if (c === ')' && --depth === 0) return script.slice(start, at++);
		}
		return script.slice(start);
	};
	const until = (end: string) => {
		const start = at;
		while (at < script.length && script[at] !== end) at += script[at] === '\\' && end !== "'" ? 2 : 1;
		return script.slice(start, at++);
	};
	const dollar = (quoted: boolean) => {
		const rest = script.slice(at);
		const name = /^\{([A-Za-z_]\w*)\}|^([A-Za-z_]\w*|[0-9@*#?$!-])/.exec(rest);
		if (rest[0] === '(') {
			at++;
			(word ??= []).push({ script: enclosed() });
		} else if (name) {
			at += name[0].length;
			(word ??= []).push({ variable: name[1] ?? name[2]! });
		} else if (rest[0] === '{') {
			// A form such as `${NAME:-value}` has a value that the guard does not know.
			at++;
			(word ??= []).push({ variable: `{${until('}')}}` });
		} else if (rest[0] === "'" && !quoted) {
			at++;
			const text = until("'");
			if (text.includes('\\')) (word ??= []).push({ variable: `'${text}'` });
			else add(text, true);
		} else add('$', quoted);
	};

	while (at < script.length) {
		const c = script[at++]!;
		if (c === '\\') {
			const next = script[at++] ?? '';
			if (next !== '\n') add(next, true);
		} else if (c === "'") add(until("'"), true);
		else if (c === '"') {
			add('', true);
			while (at < script.length && script[at] !== '"') {
				const q = script[at++]!;
				if (q === '\\' && '$`"\\\n'.includes(script[at] ?? ' ')) {
					const next = script[at++]!;
					if (next !== '\n') add(next, true);
				} else if (q === '$') dollar(true);
				else if (q === '`') (word ??= []).push({ script: until('`') });
				else add(q, true);
			}
			at++;
		} else if (c === '$') dollar(false);
		else if (c === '`') (word ??= []).push({ script: until('`') });
		else if (c === '#' && !word) while (at < script.length && script[at] !== '\n') at++;
		else if (c === ' ' || c === '\t') endWord();
		else if ((c === '<' || c === '>') && script[at] === '(') {
			at++;
			(word ??= []).push({ script: enclosed() });
		} else if (at > arithmetic && (c === '<' || c === '>' || (c === '&' && script[at] === '>'))) {
			// A number directly before the operator is a file descriptor, not an argument.
			if (word && (word as Word).every((part) => 'text' in part && /^\d*$/.test(part.text))) word = null;
			endWord();
			const operator = c + /^[<>&|-]*/.exec(script.slice(at))![0];
			at += operator.length - 1;
			redirect = operator === '<<' ? 'heredoc' : operator === '<<-' ? 'tabs' : 'file';
		} else if (c === '\n') {
			endCommand('\n');
			for (const { end, tabs, into } of pending) {
				const body: string[] = [];
				while (at < script.length) {
					const stop = script.indexOf('\n', at);
					let line = script.slice(at, stop < 0 ? script.length : stop);
					at = stop < 0 ? script.length : stop + 1;
					if (tabs) line = line.replace(/^\t+/, '');
					if (line === end) break;
					body.push(line);
				}
				into.push(body.join('\n'));
			}
			pending = [];
		} else if (c === ';' || c === '&' || c === '|') {
			const double = c !== ';' && script[at] === c;
			if (double) at++;
			endCommand(double ? c + c : c);
		} else if (c === '(' || c === ')') {
			if (c === '(' && script[at] === '(' && at > arithmetic) {
				const start = at++;
				enclosed();
				if (script[at] === ')') arithmetic = at;
				at = start;
			}
			endCommand(c);
			items.push(c);
		} else add(c, false);
	}
	endCommand('');
	return items;
}

const escape = (text: string) => text.replace(/[\\*?[\]{},]/g, '\\$&');
const unescape = (text: string) => text.replace(/\\(.)/g, '$1');
const inside = (path: string, folder: string) => path.startsWith(folder === '/' ? '/' : `${folder}/`);
const union = <T>(left: T[], right: T[]) => [...new Set([...left, ...right])];

/** The real path of an existing file or folder, with the letter case of the disk. */
function real(path: string): string {
	try {
		lstatSync(path);
	} catch {
		return path;
	}
	// This throws for a link without a target, and the guard then denies the command.
	return realpathSync.native(path);
}

/** Resolves links and `..` as the system does. A delete of a link removes the link, so the last part stays as it is unless `follow` is true. */
function resolvePath(folder: string, path: string, follow: boolean): string {
	const parts = path.split('/').filter((part) => part !== '' && part !== '.');
	const followLast = follow || /\/\.?$/.test(path);
	let current = path.startsWith('/') ? '/' : folder;
	for (const [index, part] of parts.entries()) {
		if (part === '..') current = dirname(current);
		else {
			current = join(current, part);
			if (index < parts.length - 1 || followLast) current = real(current);
		}
	}
	return current;
}

/** A shell pattern or a `find -name` pattern. `dot` lets a wildcard match a leading dot. */
function matches(pattern: string, name: string, dot: boolean): boolean {
	if (!dot && name.startsWith('.') && !/^\\?\./.test(pattern)) return false;
	const source = pattern.replace(/\\(.)|(\*)|(\?)|\[([!^]?)(\]?[^\]]*)\]|\{[^{}]*\}|([.+^$()|[\]{}])/g, (all, escaped, star, one, not, set, special) => {
		if (escaped !== undefined) return escaped.replace(/[.*+?^$(){}|[\]\\]/g, '\\$&');
		if (star) return '.*';
		if (one) return '.';
		if (set !== undefined) return `[${not ? '^' : ''}${set.replace(/\\/g, '\\\\')}]`;
		return special ? `\\${special}` : all.includes(',') || all.includes('..') ? '.*' : all.replace(/[{}]/g, '\\$&');
	});
	// The file system of macOS ignores the letter case.
	return new RegExp(`^${source}$`, 'i').test(name);
}

/** Reads the options of `git clean` one by one, because a value of `-e` can look like `-n`. */
function isDryRun(options: string[]): boolean {
	let dry = false;
	for (let index = 0; index < options.length && options[index] !== '--'; index++) {
		const option = options[index]!;
		if (option.startsWith('--')) {
			if (option === '--dry-run') dry = true;
			else if (option.startsWith('--no-d')) dry = false;
			// Git also accepts a prefix of a long option.
			else if ('--exclude'.startsWith(option)) index++;
		} else if (option.startsWith('-')) {
			const [, flags, value] = /^-([^e]*)(e.*)?$/s.exec(option)!;
			dry ||= flags!.includes('n');
			// `-e` takes the rest of the group as its value, or else the next word.
			if (value === 'e') index++;
		}
	}
	return dry;
}

class Checker {
	private readonly roots: string[];
	private readonly guarded: string[];
	private dotglob = false;
	/** The number of open `if`, loop, `case` and `{ }` blocks. */
	private blocks = 0;
	/** Whether a `cd` here surely runs (0), possibly does not run (1), or can leave the next command in the old folder (2). */
	private doubt = 0;

	constructor(private readonly guard: Guard) {
		this.roots = guard.allowed.map((folder) => resolvePath('/', folder, true));
		this.guarded = guard.protectedPaths.map((path) => resolvePath('/', path, false));
	}

	script(script: string, state: State, xargs = false): void {
		this.dotglob ||= /\bshopt\s+-s\b[^;&|\n]*\bdotglob\b/.test(script);
		const stack: State[] = [];
		const outer = this.doubt;
		let previous = '';
		/** Each folder that was possible at some point of this script. */
		let earlier = state.dirs;
		for (const item of parse(script)) {
			if (item === '(') stack.push({ dirs: state.dirs, fallback: state.fallback, changed: new Set(state.changed) });
			else if (item === ')') Object.assign(state, stack.pop());
			else {
				const leading = this.openBlocks(item.words);
				const skips = previous === '||' || previous === '|' || item.next === '|' || leading.includes('!');
				const may = previous === '&&' || this.blocks > 0;
				this.doubt = Math.max(outer, skips ? 2 : may ? 1 : 0);
				for (const part of item.words.flat()) if ('script' in part) this.script(part.script, this.copy(state), xargs);
				this.command(item.words, item.heredocs, state, xargs);
				// A chain before `&` runs in its own shell, so a `cd` in it does not stay. The chain can hold blocks, so each earlier folder stays possible.
				if (item.next === '&') state.dirs = union(state.dirs, earlier);
				// After `;`, `||` or a new line, the next command also runs if a `cd` failed or did not run.
				if (item.next !== '&&' && item.next !== '|') {
					state.dirs = union(state.dirs, state.fallback);
					state.fallback = [];
				}
				earlier = union(earlier, state.dirs);
				previous = item.next;
			}
		}
		this.doubt = outer;
	}

	/** Counts the blocks that a command opens and closes. It returns the keywords before the command. */
	private openBlocks(words: Word[]): string[] {
		const leading: string[] = [];
		for (const word of words) {
			const text = word.map((part) => ('text' in part && !part.quoted ? part.text : '?')).join('');
			if (['if', 'while', 'until', 'for', 'case', 'select', '{'].includes(text)) this.blocks++;
			else if (['fi', 'done', 'esac', '}'].includes(text)) this.blocks = Math.max(0, this.blocks - 1);
			else if (!KEYWORDS.has(text)) break;
			leading.push(text);
		}
		return leading;
	}

	private copy({ dirs, fallback, changed }: State): State {
		return { dirs, fallback, changed: new Set(changed) };
	}

	private expand(word: Word, state: State): Expanded {
		// After a `cd` that can fail, the value of `$PWD` is not known.
		const dir = state.dirs.length === 1 ? state.dirs[0] : null;
		const result = { value: '', pattern: '', unknown: false };
		const add = (value: string, pattern: string) => {
			result.value += value;
			result.pattern += pattern;
		};
		for (const [index, part] of word.entries()) {
			if ('script' in part) {
				add(`$(${part.script})`, '');
				result.unknown = true;
			} else if ('variable' in part) {
				const known: Record<string, string | null | undefined> = { TMPDIR: this.guard.tmp, HOME: process.env.HOME, PWD: dir };
				const value = state.changed.has(part.variable) ? undefined : Object.hasOwn(known, part.variable) ? known[part.variable] : undefined;
				if (value) add(value, escape(value));
				else {
					add(`$${part.variable}`, '');
					result.unknown = true;
				}
			} else {
				let text = part.text;
				if (index === 0 && !part.quoted && text.startsWith('~')) {
					const home = state.changed.has('HOME') ? undefined : process.env.HOME;
					if (home && (text.startsWith('~/') || (text === '~' && word.length === 1))) {
						add(home, escape(home));
						text = text.slice(1);
					} else result.unknown = true;
				}
				add(text, part.quoted ? escape(text) : text);
			}
		}
		return result;
	}

	private command(words: Word[], heredocs: string[], state: State, xargs: boolean): void {
		const args = words.map((word) => this.expand(word, state));
		let start = 0;
		for (; start < args.length && KEYWORDS.has(args[start]!.value); start++) {
			if (args[start]!.value === 'time' && args[start + 1]?.value === '-p') start++;
		}
		const assigned: string[] = [];
		for (; ASSIGNMENT.test(args[start]?.value ?? ''); start++) assigned.push(ASSIGNMENT.exec(args[start]!.value)![1]!);
		// An assignment without a command stays in the shell. One before a command does not change the arguments.
		if (start === args.length) for (const name of assigned) state.changed.add(name);
		// A loop sets its variable before its body runs.
		if (['for', 'select'].includes(args[start]?.value ?? '') && args[start + 1]) state.changed.add(args[start + 1]!.value);
		this.run(words.slice(start), heredocs, state, xargs);
	}

	/** `words` starts with the name of a command. */
	private run(words: Word[], heredocs: string[], state: State, xargs: boolean): void {
		if (words.length === 0) return;
		const args = words.map((word) => this.expand(word, state));
		const name = basename(args[0]!.value);
		const rest = words.slice(1);
		const values = args.slice(1).map(({ value }) => value);

		if (Object.hasOwn(WRAPPERS, name)) {
			let next = 0;
			let elsewhere = false;
			for (; next < values.length && (values[next]!.startsWith('-') || ASSIGNMENT.test(values[next]!)); next++) {
				if (name === 'command' && /^-[vV]/.test(values[next]!)) return;
				// `env -S` splits its value into a command and its arguments.
				const split = name === 'env' ? /^(?:-[i0v]*S|--split-string=?)(.*)$/s.exec(values[next]!) : null;
				if (split) {
					const words = split[1] ? [split[1], ...values.slice(next + 1)] : values.slice(next + 1);
					this.script(words.join(' '), this.copy(state), xargs);
					return;
				}
				if ((name === 'env' && values[next] === '-C') || (name === 'sudo' && values[next] === '-D')) elsewhere = true;
				if (WRAPPERS[name]!.includes(values[next]!)) next++;
			}
			// `coproc` runs in its own shell. Its command can be a block, with a name before it.
			if (name === 'coproc') this.command(rest.slice(KEYWORDS.has(values[1] ?? '') ? 1 : 0), heredocs, this.copy(state), xargs);
			else this.run(rest.slice(next), heredocs, elsewhere ? { ...this.copy(state), dirs: [null] } : state, xargs);
		} else if (name === 'xargs') {
			let next = 0;
			for (; next < values.length && values[next]!.startsWith('-'); next++) if (XARGS_VALUES.includes(values[next]!)) next++;
			this.run(rest.slice(next), heredocs, this.copy(state), true);
		} else if (SHELLS.has(name)) {
			let next = 0;
			let command = false;
			for (; next < values.length && /^[-+]./.test(values[next]!); next++) {
				command ||= /^-[a-z]*c[a-z]*$/.test(values[next]!);
				if (/^[-+][a-z]*[oO]$/.test(values[next]!)) next++;
			}
			if (command) this.script(values[next] ?? '', this.copy(state), xargs);
			else if (next === values.length) for (const body of heredocs) this.script(body, this.copy(state), xargs);
		} else if (name === 'eval') this.script(values.join(' '), state, xargs);
		// The action runs later, possibly after another `cd`, so its folder is not known.
		else if (name === 'trap') this.script(values[values[0] === '--' ? 1 : 0] ?? '', { ...this.copy(state), dirs: [null] }, xargs);
		else if (name === 'cd') this.changeFolder(args.slice(1), state);
		else if (name === 'pushd' || name === 'popd') state.dirs = [null];
		else if (['export', 'declare', 'typeset', 'local', 'readonly', 'unset', 'read'].includes(name)) {
			for (const value of values) state.changed.add(value.split('=')[0]!);
		} else if (DELETES.has(name)) {
			this.refuseXargs(name, xargs);
			this.remove(name, args.slice(1), state);
		} else if (name === 'find') this.find(rest, args.slice(1), state, xargs);
		else if (name === 'git') this.git(values, state, xargs);
	}

	private refuseXargs(name: string, xargs: boolean): void {
		if (xargs) throw new Denial(`\`${name}\` gets its paths from \`xargs\`, so they are not in the command`);
	}

	private changeFolder(args: Expanded[], state: State): void {
		const target = args.find(({ value }) => !/^-./.test(value));
		const home = state.changed.has('HOME') ? undefined : process.env.HOME;
		const path = target ? (target.unknown || target.value === '-' || WILD.test(target.pattern) ? undefined : target.value) : home;
		const before = state.dirs;
		state.dirs = before.map((dir) => (path === undefined || (dir === null && !path.startsWith('/')) ? null : resolvePath(dir ?? '/', path, true)));
		const exists = (dir: string | null) => dir === null || statSync(dir, { throwIfNoEntry: false })?.isDirectory();
		if (this.doubt === 2) state.dirs = union(state.dirs, before);
		else if (this.doubt === 1 || !state.dirs.every(exists)) state.fallback = union(state.fallback, before);
	}

	private remove(name: string, args: Expanded[], state: State): void {
		let options = true;
		let parents = false;
		for (const arg of args) {
			if (options && arg.value === '--') options = false;
			else if (options && /^-./.test(arg.value)) parents ||= name === 'rmdir' && /^(--parents$|-[a-z]*p)/.test(arg.value);
			else {
				this.path(arg, state, false);
				// `rmdir -p` also removes each folder that the path names.
				if (parents) for (let path = dirname(arg.value); path !== '.' && path !== '/'; path = dirname(path)) this.path({ value: path, pattern: escape(path), unknown: arg.unknown }, state, false);
			}
		}
	}

	private find(words: Word[], args: Expanded[], state: State, xargs: boolean): void {
		const values = args.map(({ value }) => value);
		const starts: Expanded[] = [];
		let next = 0;
		let follow = false;
		for (; /^-[HLPEXdsxf]+$/.test(values[next] ?? ''); next++) {
			// `-H` follows a start path that is a link, and `-L` follows each link.
			follow ||= /[HL]/.test(values[next]!);
			if (values[next]!.endsWith('f') && args[next + 1]) starts.push(args[++next]!);
		}
		for (; next < args.length && !/^(-|\(|\)|!|,)/.test(values[next]!); next++) starts.push(args[next]!);
		if (starts.length === 0) starts.push({ value: '.', pattern: '.', unknown: false });

		let deletes = values.includes('-delete');
		for (let index = next; index < values.length; index++) {
			if (!/^-(exec|execdir|ok|okdir)$/.test(values[index]!)) continue;
			let end = index + 1;
			while (end < values.length && values[end] !== ';' && values[end] !== '+') end++;
			const command = words.slice(index + 1, end);
			let name = 0;
			while (name < command.length && (Object.hasOwn(WRAPPERS, basename(values[index + 1 + name]!)) || ASSIGNMENT.test(values[index + 1 + name]!) || values[index + 1 + name]!.startsWith('-'))) name++;
			if (DELETES.has(basename(values[index + 1 + name] ?? ''))) {
				deletes = true;
				// A path that the command names itself, beside `{}`.
				for (const arg of args.slice(index + 2 + name, end)) if (!arg.value.startsWith('-') && !arg.value.includes('{}')) this.path(arg, state, false);
			} else this.run(command, [], this.copy(state), true);
			index = end;
		}
		if (!deletes) return;
		this.refuseXargs('find', xargs);
		if (follow || values.includes('-follow')) throw new Denial('a delete with `find` cannot follow symbolic links');

		const combined = values.some((value) => ['-o', '-or', '!', '-not', ','].includes(value));
		const names = combined ? [] : values.flatMap((value, index) => (value === '-name' || value === '-iname' ? [values[index + 1] ?? '*'] : []));
		const belowStart = values.some((value, index) => value === '-mindepth' && Number(values[index + 1]) > 0);
		for (const start of starts) {
			for (const path of this.path(start, state, true)) {
				const holds = this.guarded.filter((kept) => inside(kept, path));
				const spares = (kept: string) => names.some((pattern) => !matches(pattern, basename(kept), true));
				if (!holds.every(spares)) throw new Denial(`\`find\` in ${path} can delete ${holds.join(', ')}. Add a \`-name\` test that does not match it`);
				if (this.roots.includes(path) && !belowStart && !spares(path)) throw new Denial(`\`find\` can delete ${path} itself. Add \`-mindepth 1\``);
			}
		}
	}

	private git(values: string[], state: State, xargs: boolean): void {
		let next = 0;
		let dirs = state.dirs;
		let moved = false;
		for (; next < values.length && values[next]!.startsWith('-'); next++) {
			const option = values[next]!;
			if (option === '-C') {
				const path = values[next + 1] ?? '.';
				dirs = dirs.map((dir) => (path.includes('$') || (dir === null && !path.startsWith('/')) ? null : resolvePath(dir ?? '/', path, true)));
			}
			moved ||= /^--(git-dir|work-tree)/.test(option);
			if (['-C', '-c', '--git-dir', '--work-tree', '--namespace'].includes(option)) next++;
		}
		if (values[next] !== 'clean') return;
		const options = values.slice(next + 1);
		if (isDryRun(options)) return;
		this.refuseXargs('git clean', xargs);
		if (moved) throw new Denial('`git clean` with `--git-dir` or `--work-tree` can delete in another folder');
		for (const dir of dirs) {
			if (dir === null) throw new Denial('the guard does not know the folder of `git clean`');
			if (!this.roots.some((root) => dir === root || inside(dir, root))) throw new Denial(`\`git clean\` runs in ${dir}`);
		}
	}

	/** Checks one path of a delete in each folder that the command can run in. It returns the folders or files that the path names. */
	private path(arg: Expanded, state: State, self: boolean): string[] {
		return state.dirs.map((dir) => {
			const { value, pattern } = arg;
			if (arg.unknown) throw new Denial(`the guard does not know the value of ${value}`);
			const braces = BRACES.exec(pattern);
			if (braces && /\/|\.\./.test(braces[1]!)) throw new Denial(`the guard cannot resolve the braces in ${value}`);
			if (dir === null && !value.startsWith('/')) throw new Denial(`the guard does not know the folder of the relative path ${value}`);

			const segments = pattern.split('/');
			const first = segments.findIndex((segment) => WILD.test(segment) || BRACES.test(segment));
			if (first < 0) {
				const path = resolvePath(dir ?? '/', value, false);
				this.permit(path, value, self);
				return path;
			}
			const prefix = unescape(segments.slice(0, first).join('/'));
			const base = resolvePath(dir ?? '/', first === 0 ? '.' : prefix || '/', true);
			this.permit(base, value, true);
			this.expandPattern(base, segments.slice(first), value);
			return base;
		});
	}

	/** Follows each part of a pattern, because a match can be a link that leads out of the permitted folders. */
	private expandPattern(base: string, segments: string[], value: string): void {
		let folders = [base];
		for (const [index, segment] of segments.entries()) {
			const last = index === segments.length - 1;
			if (segment === '') continue;
			const wild = WILD.test(segment) || BRACES.test(segment);
			if (unescape(segment) === '..' || (wild && !last && segment.startsWith('.'))) throw new Denial(`${value} has \`..\` after a wildcard`);
			folders = folders.flatMap((folder) => {
				for (const kept of this.guarded) {
					if (dirname(kept).toLowerCase() === folder.toLowerCase() && matches(segment, basename(kept), this.dotglob)) throw new Denial(`${value} can match ${kept}`);
				}
				if (last) return [];
				let names = [unescape(segment)];
				if (wild) {
					try {
						names = readdirSync(folder).filter((name) => matches(segment, name, this.dotglob));
					} catch {
						names = [];
					}
				}
				return names.map((name) => {
					const path = real(join(folder, name));
					this.permit(path, value, true);
					return path;
				});
			});
		}
	}

	private permit(path: string, value: string, self: boolean): void {
		const lower = path.toLowerCase();
		for (const kept of this.guarded) {
			if (lower === kept.toLowerCase() || inside(lower, kept.toLowerCase())) throw new Denial(`${value} is ${path}, which is protected`);
		}
		if (this.roots.some((root) => inside(path, root) || (self && path === root))) return;
		throw new Denial(this.roots.includes(path) ? `${value} is a permitted folder itself` : `${value} is ${path}, which is outside the permitted folders`);
	}
}

/** Returns why a command must not run, or null. It looks only at the commands that delete files. */
export function checkDelete(command: string, guard: Guard): string | null {
	try {
		new Checker(guard).script(command, { dirs: [resolvePath('/', guard.cwd, true)], fallback: [], changed: new Set() });
		return null;
	} catch (error) {
		if (!(error instanceof Denial)) throw error;
		return `The delete guard denies this command: ${error.message}. You can delete only inside these folders: ${guard.allowed.join(', ')}. Use a literal path or a path below "$TMPDIR".`;
	}
}

/** The `PreToolUse` callback for `Bash`. An error in the guard denies the command. */
export function deleteGuard(guard: Omit<Guard, 'cwd'>, check = checkDelete): HookCallback {
	return async (input) => {
		if (input.hook_event_name !== 'PreToolUse') return {};
		let reason: string | null;
		try {
			const { command } = input.tool_input as { command: string };
			reason = check(command, { ...guard, cwd: input.cwd });
		} catch (error) {
			reason = `The delete guard failed, so it denies this command: ${error instanceof Error ? error.message : String(error)}`;
		}
		return reason ? { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason } } : {};
	};
}

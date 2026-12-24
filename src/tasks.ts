import type { Batch } from './schemas.js';

export type Task = { number: string; done: boolean; text: string; line: number };
export type Section = { number: number; title: string; tasks: Task[]; markdown: string };

export function parseTasks(markdown: string): Section[] {
	const lines = markdown.split('\n');
	const sections: Section[] = [];
	let open: Section | undefined;
	let fence = false;
	lines.forEach((content, line) => {
		if (/^\s*(```|~~~)/.test(content)) fence = !fence;
		const heading = !fence && /^## (?:(\d+)\.?\s+)?(.*)$/.exec(content);
		if (heading) {
			open = heading[1] ? { number: Number(heading[1]), title: heading[2]!.trim(), tasks: [], markdown: '' } : undefined;
			if (open) sections.push(open);
		}
		const box = !fence && /^\s*[-*] \[([ xX])\]\s+(.*)$/.exec(content);
		if (box) {
			const numbered = /^(\d+)\.(\d+)\s+(.*)$/.exec(box[2]!);
			if (!open || !numbered || Number(numbered[1]) !== open.number) {
				throw new Error(`tasks.md line ${line + 1}: a task needs the number of its section, such as "2.1": ${content.trim()}`);
			}
			open.tasks.push({ number: `${numbered[1]}.${numbered[2]}`, done: box[1] !== ' ', text: numbered[3]!, line });
		}
		if (open) open.markdown += `${content}\n`;
	});
	const numbers = sections.flatMap((section) => section.tasks.map((task) => task.number));
	const twice = numbers.find((number, index) => numbers.indexOf(number) !== index);
	if (twice) throw new Error(`tasks.md has the task number ${twice} twice`);
	return sections;
}

/** The batch that the arbiter must pick: all open tasks of the first section that has one. */
export function expectedBatch(sections: Section[]): Batch | null {
	const section = sections.find(({ tasks }) => tasks.some((task) => !task.done));
	return section ? { section: section.number, tasks: section.tasks.filter((task) => !task.done).map((task) => task.number) } : null;
}

export function tickTasks(markdown: string, numbers: string[]): string {
	const lines = markdown.split('\n');
	for (const task of parseTasks(markdown).flatMap((section) => section.tasks)) {
		if (numbers.includes(task.number)) lines[task.line] = lines[task.line]!.replace('[ ]', '[x]');
	}
	return lines.join('\n');
}

export function nextTaskNumber(sections: Section[], section: number): string {
	const used = sections.find(({ number }) => number === section)?.tasks.map((task) => Number(task.number.split('.')[1])) ?? [];
	return `${section}.${Math.max(0, ...used) + 1}`;
}

/** Adds a rendered task line after the last task of its section. A task can cover several lines. */
export function insertTask(markdown: string, number: string, rendered: string): string {
	const sections = parseTasks(markdown);
	const section = sections.find((candidate) => candidate.number === Number(number.split('.')[0]));
	const last = section?.tasks.at(-1);
	if (!last) throw new Error(`tasks.md has no section with tasks for ${number}`);
	const lines = markdown.split('\n');
	let at = last.line + 1;
	while (at < lines.length && /^\s+\S/.test(lines[at]!)) at++;
	lines.splice(at, 0, rendered);
	return lines.join('\n');
}

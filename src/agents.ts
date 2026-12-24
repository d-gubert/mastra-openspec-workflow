import { mkdir } from 'node:fs/promises';
import { getSessionInfo } from '@anthropic-ai/claude-agent-sdk';
import { getCurrentSpan } from '@mastra/core/observability/context-storage';
import { ClaudeSDKAgent, type ClaudeSDKOptions } from '@mastra/claude';
import type { z } from 'zod';
import { cleanEnv } from './env.js';

export type Role = 'arbiter' | 'implementer' | 'reviewer';

/** Aliases resolve to the latest version that the plan offers. */
export const MODELS: Record<Role, string> = { arbiter: 'opus', implementer: 'sonnet', reviewer: 'opus' };

/**
 * The environment of an agent. `tmp` is the temporary folder of its session.
 * The `GIT_CONFIG_*` variables make every `git push` fail, whatever command starts it.
 */
export function agentEnv(tmp?: string): Record<string, string | undefined> {
	const env = cleanEnv();
	env.GIT_CONFIG_COUNT = '1';
	env.GIT_CONFIG_KEY_0 = 'url.push-is-disabled://.pushInsteadOf';
	env.GIT_CONFIG_VALUE_0 = '';
	env.CLAUDE_CODE_SHELL = '/bin/bash';
	// A background command holds the session open after the final answer, and its end asks for a second answer that replaces the first.
	env.CLAUDE_CODE_DISABLE_BACKGROUND_TASKS = '1';
	if (tmp) env.TMPDIR = tmp;
	return env;
}

/** Options that every role shares. Skills come from the user folder, project rules from the code folder. */
export function baseOptions(role: Role): ClaudeSDKOptions {
	return {
		model: MODELS[role],
		env: agentEnv(),
		permissionMode: 'dontAsk',
		settingSources: ['user', 'project'],
		// Personal hooks, memory and output style must not change what an agent does.
		settings: { disableAllHooks: true, autoMemoryEnabled: false, outputStyle: 'default' },
		strictMcpConfig: true,
	};
}

export type AskInput<T> = {
	role: Role;
	/** The caller chooses the ID, because the Mastra wrapper does not return the one that Claude chooses. */
	sessionId: string;
	message: string;
	schema: z.ZodType<T>;
	options: ClaudeSDKOptions;
	/** Rules that a JSON schema cannot express. A non-empty list goes back to the same session. */
	check?: (answer: T) => string[];
	timeoutMinutes?: number;
};

export class AgentError extends Error {}

const real = { generate: ClaudeSDKAgent.prototype.generate, resumeGenerate: ClaudeSDKAgent.prototype.resumeGenerate };

/** A test must never use the Claude account. Node sets the variable for each test file, and the child processes of a test inherit it. */
function refuseModelInTests(method: keyof typeof real) {
	if (process.env.NODE_TEST_CONTEXT && ClaudeSDKAgent.prototype[method] === real[method]) throw new Error('a test tried to start a real agent');
}

/** Sends one message to an agent. It resumes the session if the session exists. */
export async function ask<T>(input: AskInput<T>): Promise<T> {
	const { role, sessionId, schema, options, check, timeoutMinutes = 40 } = input;
	const agent = new ClaudeSDKAgent({ id: role, description: `OpenSpec ${role}`, sdkOptions: { ...baseOptions(role), ...options } });
	let message = input.message;
	for (let attempt = 1; ; attempt++) {
		const answer = await send(message);
		const problems = check?.(answer) ?? [];
		if (problems.length === 0) return answer;
		if (attempt === 3) throw new AgentError(`The ${role} gave an answer that breaks the rules 3 times:\n- ${problems.join('\n- ')}`);
		console.warn(`[${role}] answer ${attempt} breaks the rules: ${problems.join('; ')}`);
		message = `Your answer breaks these rules:\n- ${problems.join('\n- ')}\nSend a complete corrected answer.`;
	}

	async function send(text: string): Promise<T> {
		// The agent is not registered in Mastra, so the span of the step must link it to the trace.
		const tracingContext = { currentSpan: getCurrentSpan() };
		const run = { tracingContext, structuredOutput: { schema }, abortSignal: AbortSignal.timeout(timeoutMinutes * 60_000) } as never;
		try {
			// macOS can remove old temporary files while a run waits, so each message makes the folder again.
			if (options.env?.TMPDIR) await mkdir(options.env.TMPDIR, { recursive: true });
			const exists = await getSessionInfo(sessionId, options.cwd ? { dir: options.cwd } : undefined);
			refuseModelInTests(exists ? 'resumeGenerate' : 'generate');
			const output = exists
				? await agent.resumeGenerate({ sessionId, message: text }, run)
				: await agent.generate(text, { ...(run as object), sdkOptions: { sessionId } } as never);
			return schema.parse((output as { object?: unknown }).object);
		} catch (error) {
			const cause = error instanceof Error && error.cause instanceof Error ? ` (${error.cause.message})` : '';
			throw new AgentError(`The ${role} failed: ${error instanceof Error ? error.message : String(error)}${cause}`, { cause: error });
		}
	}
}


import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { test } from 'node:test';
import { promisify } from 'node:util';
import { getCurrentSpan } from '@mastra/core/observability/context-storage';
import { DuckDBStore } from '@mastra/duckdb';
import { setup, startRun } from './testing/scripted.js';

const { mastra } = await import('./mastra/index.js');
const dataDir = process.env.OPENSPEC_WORKFLOW_DATA!;

test('a second process works without telemetry while this one holds the database', async () => {
	const { stderr } = await promisify(execFile)(process.execPath, ['--import', 'tsx', 'src/cli.ts', 'list']);
	assert.match(stderr, new RegExp(`records no traces or metrics: process ${process.pid} uses`));
});

test('a run leaves a trace and metrics, and the agents work inside the span of their step', async () => {
	const spans: (string | undefined)[] = [];
	const { settings } = setup({ code: () => void spans.push(getCurrentSpan()?.id) });
	assert.equal((await startRun({ ...settings, checkpoints: [1] })).status, 'waiting');
	await mastra.shutdown();

	const store = new DuckDBStore({ path: join(dataDir, 'observability.duckdb') });
	try {
		const { spans: roots } = await store.observability.listTraces({});
		assert.deepEqual(roots.map(({ entityId }) => entityId), ['openspec-development']);
		const trace = await store.observability.getTrace({ traceId: roots[0]!.traceId });
		const step = trace?.spans.find(({ spanId }) => spanId === spans[0]);
		assert.match(step?.name ?? '', /implement/);
		const { metrics } = await store.observability.listMetrics({});
		assert.ok(metrics.some(({ name }) => name.includes('workflow')), JSON.stringify(metrics.map(({ name }) => name)));
	} finally {
		await store.close();
	}
});

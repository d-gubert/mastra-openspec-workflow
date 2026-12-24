import { join } from 'node:path';
import { MastraCompositeStore } from '@mastra/core/storage';
import { DuckDBStore } from '@mastra/duckdb';
import { LibSQLStore } from '@mastra/libsql';
import { MastraStorageExporter, Observability, SensitiveDataFilter } from '@mastra/observability';

/**
 * The runs stay in LibSQL. The traces, metrics and logs go to DuckDB, because LibSQL cannot store metrics.
 * Only one process can open a DuckDB file. A second one, such as a run beside Studio, works without telemetry.
 */
export async function openStorage(dataDir: string) {
	const runs = new LibSQLStore({ id: 'runs', url: `file:${join(dataDir, 'mastra.db')}` });
	const telemetry = await openTelemetry(join(dataDir, 'observability.duckdb'));
	if (!telemetry) return { storage: runs };
	return {
		storage: new MastraCompositeStore({ id: 'storage', default: runs, domains: { observability: telemetry.observability } }),
		observability: new Observability({
			configs: {
				default: {
					serviceName: 'mastra-openspec-workflow',
					exporters: [new MastraStorageExporter()],
					spanOutputProcessors: [new SensitiveDataFilter()],
				},
			},
		}),
	};
}

async function openTelemetry(path: string): Promise<DuckDBStore | null> {
	const store = new DuckDBStore({ id: 'telemetry', path });
	try {
		await store.observability.init();
		return store;
	} catch (error) {
		await store.close();
		const text = error instanceof Error ? error.message : String(error);
		const holder = /Conflicting lock is held.*?\(PID (\d+)\)/.exec(text)?.[1];
		console.warn(`This process records no traces or metrics: ${holder ? `process ${holder} uses ${path}` : text}`);
		return null;
	}
}

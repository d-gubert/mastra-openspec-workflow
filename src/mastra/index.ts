import { mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { Mastra } from '@mastra/core/mastra';
import { openspecWorkflow } from '../workflow.js';
import { openStorage } from './storage.js';

/** One fixed folder, because `mastra dev` and the command line start in different folders. */
export const dataDir = process.env.OPENSPEC_WORKFLOW_DATA ?? join(homedir(), '.local', 'share', 'mastra-openspec-workflow');
mkdirSync(dataDir, { recursive: true });

export const mastra = new Mastra({
	workflows: { openspecWorkflow },
	...(await openStorage(dataDir)),
});

import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { makeSample } from './sample.js';

// Makes a throwaway repository and store for a manual run, and prints its folder. This script starts no agent, but `start` with its settings uses real ones.
const sample = makeSample();
const settings = { change: sample.change, store: sample.store, repoPath: sample.repoPath, testCommands: ['npm test'], checkpoints: [1, 2] };
writeFileSync(join(sample.root, 'settings.json'), JSON.stringify(settings, null, 2));
console.log(sample.root);

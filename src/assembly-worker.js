import { parentPort, workerData } from 'node:worker_threads';
import { finishSequence, rankSequence } from './assembly-proposal.js';

const ranked = rankSequence(workerData);
parentPort.once('message', (request) => {
  parentPort.postMessage(finishSequence(ranked, request));
  parentPort.close();
});

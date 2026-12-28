/** A helper worker for Node (tests and measurements): the same code as in the browser, on worker_threads. See tests/node-team.ts. */
import { parentPort } from 'node:worker_threads';
import { helperMain } from './team';
import './client';

const on = helperMain({ post: (m, t) => parentPort!.postMessage(m, t as never), listen: () => undefined });
parentPort!.on('message', on);

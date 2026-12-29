/** Writes the list of tools for the relay (relay/src/tools.json) from the definitions the app uses. */
import { writeFileSync } from 'node:fs';
import '../src/components/index';
import { connectTools } from '../src/ai/connect-tools';
writeFileSync(new URL('../relay/src/tools.json', import.meta.url), JSON.stringify(connectTools(), null, 1) + '\n');

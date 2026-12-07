// @ts-check
// The action's entry point (action.yml runs it with GitHub's Node). The work is in notify.mjs.
import { appendFileSync } from 'node:fs';
import { run } from './notify.mjs';

const outputs = process.env.GITHUB_OUTPUT;
process.exitCode = await run({
  env: process.env,
  output: (name, value) => {
    if (outputs) appendFileSync(outputs, `${name}=${value}\n`);
  },
});

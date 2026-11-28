// main.ts -- the driver make.fun's harness runs (node /bot/main.ts on node22).
//
// It reads the cases from <MAKEFUN_INPUT_DIR>/cases.json (default /input), a JSON array of
// { id, input }, answers each one in order with run() from my own solve.js, and writes the answers as a
// JSON array to <MAKEFUN_OUTPUT_DIR>/answers.json (default /output). This file is my own; solve.js next
// to it is what I wrote to be faster than makefun-diff 1.0.0 while returning its exact patch.
//
// V8's incremental marking is switched off before solve.js is imported, so every bit of the run happens
// under it (the house baseline runs with --no-incremental-marking, and an entry is allowed to tune V8 --
// with marking off there is no incremental-marking step stealing time from the diff).

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setFlagsFromString } from 'node:v8';

setFlagsFromString('--no-incremental-marking');

// solve.js is plain JavaScript; this import names its types by hand because a .js module carries none.
const solve = (await import(new URL('./solve.js', import.meta.url).href)) as {
  run: (input: unknown) => string;
};

// The container mounts the case file at /input and the writable output directory at /output; the
// environment variables stand in for those two when this runs outside a container.
const inputDir = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const outputDir = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

const cases = JSON.parse(readFileSync(join(inputDir, 'cases.json'), 'utf8')) as Array<{
  id: string;
  input: unknown;
}>;

const answers: string[] = new Array(cases.length);
for (let i = 0; i < cases.length; i++) answers[i] = solve.run(cases[i].input);

writeFileSync(join(outputDir, 'answers.json'), JSON.stringify(answers));

# makefun-diff-speed-01

[![make.fun · diff-speed-01-run-20261126](https://make.fun/badge/diff-speed-01-run-20261126.svg)](https://make.fun/bounty/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![rank](https://make.fun/badge/diff-speed-01-run-20261126/alicia-keriting/makefun-diff-speed-01/rank.svg)](https://make.fun/bounty/diff-speed-01-run-20261126/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![reward](https://make.fun/badge/diff-speed-01-run-20261126/alicia-keriting/makefun-diff-speed-01/reward.svg)](https://make.fun/bounty/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)

A line diff that produces the same patch as make.fun's reference differ and runs it as cheaply as I can.

The patch format, the split into lines, the common prefix and suffix, and the Myers search with its tie-breaks are all fixed by the bounty, so the value here is in how little work each case costs: lines are compared by interned keys instead of string work in the inner loop, the search keeps flat typed arrays, and the patch is assembled in one pass.

## Run it

```sh
node main.ts
```

It reads `cases.json` from the input directory and writes `answers.json` to the output directory.

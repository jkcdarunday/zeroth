# Zeroth in CI

`examples/ci/zeroth-review.yml` is a GitHub workflow that reviews pull requests and writes a comment. It needs a runner that
can reach your model server, and `bubblewrap` for commands in the sandbox. Set the variable `MODEL_SERVER`, the secret
`MODEL_API_KEY` if there is one, and `ZEROTH_CLI` to the path of `out/server/index.mjs` on the runner.

Elsewhere it is one command, which leaves with 1 when it failed:

```sh
node index.mjs run --server http://models:8080 -p auto --goal --timeout 60 "Make the tests in this repository pass"
git diff --quiet || git commit -am "Fix the tests"
```

Keep `-p read-only` for anything that reads the work of strangers. Commands run without network in every mode but `full`.

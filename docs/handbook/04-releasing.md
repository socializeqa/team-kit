# 04 · Releasing a version

A release is a commit that carries the new `src/`, the compiled `dist/`, the
new `package.json` version, and a git tag with the same number. Apps install
the tag, so the tag is the release.

## The steps

1. **Change `src/`** and add or update the test beside it (`*.test.ts`,
   Vitest). Tests are excluded from the compile (`tsconfig.json`).
2. **Check:** `pnpm typecheck`, then `pnpm test`.
3. **Compile:** `pnpm compile` (this runs `tsc` and rewrites `dist/`). Commit
   `dist/` with the source in the same commit.
4. **Version:** set `version` in `package.json`.
   - A new option, export or module is a minor bump (the `tap` module was
     3.1.0).
   - A removed or renamed option, or a changed default that breaks a caller, is
     a major bump (dropping the cron `dsn` option was 3.0.0).
   - A fix with no surface change is a patch bump.
5. **A new subpath** needs three edits in the same commit: a line in
   `exports` in `package.json` (`"./name": "./dist/name.js"`), a line in
   `src/index.ts` (`export * as name from "./name.js"`, with its types), and the
   file itself. The root `package.json` `description` and the README follow the
   surface.
6. **Handbook:** a commit that changes product code also changes
   `docs/handbook/`, or carries `[skip handbook]` alone on its own line when
   nothing a reader needs changed. The house commit check enforces this on
   every repo. A new module's chapter-02 entry is the usual edit.
7. **Commit** with a short subject that says the change ("Add the tap module
   for Tap card payments"). The version lives in the tag and `package.json`,
   not in the subject. The house commit rules apply: no AI trailer, no
   `--no-verify`, no force push.
8. **Tag** the commit `vX.Y.Z` and push the branch and the tag. A release
   waits for the owner's word to push, like every push.
9. **Move the apps**: each app takes the tag on its own schedule (chapter 01),
   so an old pin keeps working until someone bumps it.

## What CI proves (`.github/workflows/ci.yml`)

On every push to `main` and every pull request, on Node 22 with pnpm:

1. `pnpm install --frozen-lockfile`
2. `pnpm run typecheck`
3. `pnpm run test`
4. `pnpm run compile`, then `git diff --exit-code -- dist`. If a committed file
   differs from what `src/` compiles to, the job fails with "dist/ is stale".

Step 4 is why `dist/` is safe to commit: nobody can ship a `dist/` that does
not match its source.

On a Windows machine a fresh compile can differ from the working tree only in
line endings (Git converts them on commit). Compare with
`diff -r --strip-trailing-cr`; CI runs on Linux and is the authority.

## Rules that never bend

- **No install-time scripts.** The kit has no `build`, `prepare`, `prepack` or
  install script, and gains none. npm prepares a git dependency that has one by
  installing the kit's dev tools inside every app's install, which breaks the
  app's CI. The compile script is called `compile` for that reason. (The
  sibling `panel-kit` holds the same line with a test; chapter 05 notes that
  this repo has none.)
- **Configuration is passed in.** No `process.env` in `src/`.
- **Nothing throws** out of a send or a call, except `cron.watched`'s rethrow.
- **`dist/` is committed and matches `src/`.**
- **No secret, client data or business logic in the repo.** The repository is
  public so any machine can install it with no login.
- **One home per helper.** Before adding a function, check that no app already
  holds a copy; when one does, the app's copy goes and the kit's stays.

This handbook describes `main` and its tags only. Branches that are not on
`main` are listed in chapter 05.

---
description: Write a Conventional Commit message for the staged diff — commit types cut per-package releases here
---

Write a commit message for the currently STAGED changes.

1. Style: Conventional Commits 1.0.0. Subject `type(scope): description` — imperative mood,
   lowercase first word, max 72 chars, no trailing period. The scope is the package name (`core`,
   `sandbox`, `ci`, `attest`, `models`); omit it for cross-cutting changes.
2. THE TYPE CUTS RELEASES: release-please derives each package's version from the commit type
   (`feat` = minor, `fix` = patch, `BREAKING CHANGE` footer or `!` = minor pre-1.0). Pick the type
   from the EFFECT of the change, never from diff size. `refactor` for structure-only, `test` for
   test-only, `build` for deps/tooling, `ci` for workflows.
3. Run `git diff --cached --stat` and `git diff --cached` to see what is actually staged. If nothing
   is staged, say so and stop.
4. Body: explain why, wrap at 72 columns, never narrate the diff file by file. Describe only what
   the staged diff actually changes.
5. Output the finished message in a single fenced code block, ready to paste. No commentary, no
   emoji, no mention of AI assistance.

# Plan: work with X's new web client

Spec: `docs/specs/SPEC-new-x-client.md` (approved 3 Dec 2026). One commit per task, in this order.

- [x] **1. `page-badges`**
  - Do: add `main article` and `main li` to the badge targets. In an article, skip handles inside a nested article. Find the profile header `@<handle>` span from the current path, not the path at load. Read your own handle from the **Profile** nav link too.
  - Files: `src/dom-badge.ts`, `src/content.ts`, `src/dom-badge.test.ts`.
  - Verify: the new test fails on the old code and passes on the new. Run `npm test` and `npm run build`. Then check the badges in the owner's Chrome.
- [x] **2. `list-changes`**
  - Do: match `api.x.com/graphql/…`. Map operation names to actions explicitly. Learn `rest_id → screen_name` pairs from GraphQL responses (at most 2,000, in memory).
  - Files: `src/intercept.ts`, new `src/intercept.test.ts`.
  - Verify: the new test fails on the old code. The owner adds and removes someone, and the badge changes without a sync.
- [x] **3. `lists-link`**
  - Do: **Open Lists on X** opens `x.com/<selfHandle>/lists` when `selfHandle` is stored.
  - Files: `src/popup.ts`.
  - Verify: `npm test`, `npm run build`, then click the button.

## Status

All three tasks are built and committed, plus two fixes from a Codex review (`5521d53`). Tests and build pass.

Checked in the owner's Chrome on 3 Dec 2026:

- Badges appear on the following page.
- Add and remove from a profile reached by a link: 4 of 4 changes reported with the handle and applied without a sync.
- Add and remove from a profile opened by a full page load: 2 of 2 reported with the handle. The add-to-list screen's own request carries it.

Open follow-up: confirm on a real repost that the badge names the author, not the reposter (the spec's repost assumption). Then archive the spec and this plan.

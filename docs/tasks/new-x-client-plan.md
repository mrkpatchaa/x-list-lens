# Plan: work with X's new web client

Spec: `docs/specs/SPEC-new-x-client.md` (approved 3 Dec 2026). One commit per task, in this order.

- [ ] **1. `page-badges`**
  - Do: add `main article` and `main li` to the badge targets. In an article, skip handles inside a nested article. Find the profile header `@<handle>` span from the current path, not the path at load. Read your own handle from the **Profile** nav link too.
  - Files: `src/dom-badge.ts`, `src/content.ts`, `src/dom-badge.test.ts`.
  - Verify: the new test fails on the old code and passes on the new. Run `npm test` and `npm run build`. Then check the badges in the owner's Chrome.
- [ ] **2. `list-changes`**
  - Do: match `api.x.com/graphql/…`. Map operation names to actions explicitly. Learn `rest_id → screen_name` pairs from GraphQL responses (at most 2,000, in memory).
  - Files: `src/intercept.ts`, new `src/intercept.test.ts`.
  - Verify: the new test fails on the old code. The owner adds and removes someone, and the badge changes without a sync.
- [ ] **3. `lists-link`**
  - Do: **Open Lists on X** opens `x.com/<selfHandle>/lists` when `selfHandle` is stored.
  - Files: `src/popup.ts`.
  - Verify: `npm test`, `npm run build`, then click the button.

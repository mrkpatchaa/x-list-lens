# SPEC: Work with X's new web client

Status: draft, December 2026. Waiting for the owner's review.

## Intent

In late 2026, X shipped a new web client to the owner's account. ListLens stopped working in it:

- No badges appear.
- Adding or removing someone from a list no longer updates the badge.
- The popup's **Open Lists on X** button opens a blank page.

Sync still works. It calls the old `x.com/i/api/graphql/…` endpoints with query IDs that ListLens learned before the change, and X still answers them (the owner checked on 3 Dec 2026).

The goal is that ListLens does its core job again in the new client. When you see an account, its badge tells you whether it is on one of your lists.

## Goals

- Badges appear on posts, quoted posts, profile headers and user lists (following, followers, list members) in the new client.
- Adding or removing someone in the new client updates the badge without a sync.
- **Open Lists on X** opens a page that shows your lists.
- Users who still get the old client see no change.

## Non-goals

- Rebuild sync on the new `api.x.com` queries. Sync works today. See "Later: new-client setup" below.
- New features of any kind.

## Anti-goals

- A badge on the wrong account. A missing badge is better than a wrong one.
- Badges on mentions inside post text, or on every link to a profile.
- Noticeably slower scrolling on the home timeline.

## What the new client looks like

Recorded on 3 Dec 2026 in the owner's signed-in Chrome profile.

**Requests**

- GraphQL calls go to `https://api.x.com/graphql/<queryId>/<operationName>`, not `https://x.com/i/api/graphql/…`.
- Operation names changed. Most are lower camel case and end in `Query` (`viewerQuery`, `listMembersQuery`, `listAddMemberSlotQuery`).
- Add to a list: `POST …/ListMemberAdd`. The body is `{"queryId": "…", "variables": {"listId": "<digits>", "userId": "<digits>"}}`. The response is `{"data": {"list_member_add_v4": {"__typename": …}}}`.
- Remove from a list: `POST …/setListMembershipRemoveMutation`. The body has the same shape. The response is `{"data": {"list_member_remove_v3": {"__typename": …, "id": …}}}`.
- Neither response names the user. The add-to-list screen is its own route, `/i/lists/add_member?user_id=<digits>`. Before you reach it, the profile page has already loaded `UserByScreenName`, whose response holds `user_result_by_screen_name`.
- `x.com/i/lists` renders a blank main column. Your lists are at `x.com/<handle>/lists`. That page arrives with its data inside it and makes no lists request.

**Page structure**

- Almost no `data-testid` attributes are left. None of the selectors in `BADGE_TARGET_SELECTOR` match.
- A post is an `<article>`. A quoted post is an `<article>` nested inside it. In every post sampled (12 of 12), the first `a[href="/<handle>"]` whose text is `@<handle>` was the author, and matched the handle in the post's `/status/` link. Mentions in the post text come later in the article.
- A user in a following list is an `<li>` inside `<main>`. The first `@<handle>` link in the `<li>` is that user.
- The profile header has a `<span>` with the text `@<handle>` above the first `<article>`. The page path gives the same handle.
- Your own handle: the side-nav link with `aria-label="Profile"` and `href="/<handle>"`.
- No element carries a user ID (`data-testid="<id>-follow"` is gone). So `findHandleForUserId()` in `dom-badge.ts` finds nothing in the new client.

## Modules

| Module id | Job | Depends on |
|---|---|---|
| `page-badges` | Find accounts on the page in both clients and paint badges | none |
| `list-changes` | See add and remove in the new client and update the cache | none |
| `lists-link` | Point **Open Lists on X** at a page that shows lists | none |

Build order: `page-badges`, then `list-changes`, then `lists-link`. Each one is one commit and can ship alone.

### `page-badges`

- Keep the old selectors. Add new-client targets beside them:
  - every `main article`,
  - every `main li` that holds a `@<handle>` link,
  - the profile header `@<handle>` span when the page path is a profile.
- In an article, take the first `a[href="/<h>"]` whose trimmed text is `@<h>` (same handle, case ignored) and that is not inside a nested article. A nested article gets its own badge.
- In an `<li>`, take the first such link.
- On a profile, take the header span only when its handle equals the path handle.
- Place the badge right after the `@<handle>` element, as today.
- Read your own handle from the **Profile** nav link as well as from `AppTabBar_Profile_Link`.
- Builder's call: how to keep this cheap on a long timeline. The current IntersectionObserver and paint-attempt limits must still apply.

### `list-changes`

- `intercept.ts` matches both `x.com/i/api/graphql/<id>/<op>` and `api.x.com/graphql/<id>/<op>`.
- Map operation names to actions explicitly:
  - `ListAddMember`, `ListMemberAdd` → add,
  - `ListRemoveMember`, `setListMembershipRemoveMutation` → remove.
  
  Today any watched name other than `ListRemoveMember` counts as an add. That would record the new remove as an add.
- Read `listId` and `userId` from the JSON body `variables`, as today. Body and response checks stay as strict as today.
- Handle for the user: the responses do not name the user, and the page has no user IDs. So the interceptor remembers `rest_id → screen_name` pairs from `UserByScreenName` responses in a small in-memory map (at most 200 entries, page lifetime, never stored). It adds the handle to the mutation message when the map has it. `userHandles` and a full sync stay the fallbacks, as today.
- Builder must verify first: the `UserByScreenName` response shape (where `rest_id` and `screen_name` sit), and whether `listAddMemberSlotQuery` also carries them.
- Do not harvest the new mutation query IDs. ListLens never calls them.

### `lists-link`

- **Open Lists on X** opens `https://x.com/<selfHandle>/lists` when `selfHandle` is stored, and `https://x.com/i/lists` otherwise.
- The setup copy that says "open your Lists page" stays true in both clients.

## Data

No new stored keys. The `rest_id → screen_name` map lives only in the page's memory and is lost on reload. Nothing leaves the device, and ListLens still talks only to x.com.

## Commands

```bash
npm test          # vitest, all tests
npm run build     # tsc + vite build into dist/
```

## Testing

- `page-badges`: one Vitest DOM test in `src/dom-badge.test.ts`. It uses a trimmed copy of the new markup: a post with a quoted post and a mention, an `<li>` user cell and a profile header. It expects the right handle for each and no handle for the mention. It must fail on today's code.
- `list-changes`: one test in a new `src/intercept.test.ts` through the real module. It stubs `fetch`, sends a `UserByScreenName` response and then the new add and remove, and expects `X_LIST_MUTATION` posts with the right action and handle. It must fail on today's code.
- `lists-link`: no test. It is a URL change.
- Manual check in the owner's Chrome profile after `npm run build` and reloading the extension:
  - badges on the home timeline, a profile, and the following page,
  - add someone to a list and see the badge change without a sync,
  - remove them and see it go.

## Boundaries

- Always: run `npm test` and `npm run build` before each commit. Keep the old-client paths working.
- Ask first: any change to sync, stored keys, permissions or the manifest.
- Never: call X's mutation endpoints from ListLens. Store page content beyond handles and list IDs. Send anything off the device.

## Success criteria

1. In the new client, badges show on posts, quoted posts, profile headers and following and followers lists. No badge appears on a mention in post text.
2. Adding someone to a list in the new client updates that person's badge in the open tab within a second, without a sync. Removing works too.
3. A remove in the new client is never recorded as an add.
4. **Open Lists on X** opens the owner's lists page.
5. All existing tests pass, plus the two new tests. Both new tests fail on the code before the change.

## Later: new-client setup (not in this spec)

On a fresh install in the new client, setup cannot finish, because the lists page makes no lists request. Sync also depends on X keeping the old endpoints alive. Rebuilding setup and sync on `api.x.com` (`listMembersQuery` and the lists queries) is its own project. Start it when the old endpoints stop answering, or before ListLens is offered to other users.

## Open questions

None for the owner. The builder must check the two response shapes named under `list-changes` before coding.

# ListLens for X

A Chrome extension that shows, inline on X/Twitter, which of **your** Lists each account belongs to.

Every account you come across gets a small list badge next to its handle. Hover, focus, or tap it to see the list names. You can also turn on a faint marker for accounts that are in none of your lists (**Mark people not in any list** in the popup). It never appears on your own account. To tell lists apart at a glance, click the dot next to a list in the popup to give it a color. The badge then shows a dot for each colored list, up to three. Each time you open the popup, the **Revisit** card picks a random person from your own lists. Click the handle to open their profile, or **Another** to pick someone else. The search box in **Your lists** finds lists by name and people by `@handle`. Click a person to open their profile. It matches handles only, because ListLens does not store display names. Badges appear on timeline posts, profile headers, and user cells (followers, search results, and “who to follow”).

---

## How it works

X has no public API for reading your Lists, so ListLens reads them the same way the X web app does — by calling X’s internal GraphQL endpoints with your existing browser session.

Those endpoints are versioned by an opaque query ID that changes whenever X ships a new build, so the IDs can’t be hardcoded. Instead, the extension watches X make the calls itself and learns the current IDs. That is why there is a one-time setup step.

Five pieces run in separate extension contexts:

| File | Context | Job |
|---|---|---|
| `src/intercept.ts` | page (MAIN world) | Observes `fetch`/`XHR` to learn GraphQL query IDs and notice successful list add/remove operations |
| `src/content.ts` | content script | Validates the page bridge and paints accessible badges |
| `src/background.ts` | service worker | Calls X’s API, paginates safely, coordinates sync work, and commits the local cache |
| `src/popup.ts` | popup | Setup guidance, progress, recovery, and sync status |
| `src/list-ownership.ts` | shared parser | Reads Lists management/ownership responses and rejects non-owned records |
| `src/shared.ts` | all extension contexts | Message names, storage keys, and persisted types |

`intercept.ts` deliberately has **no runtime imports**. A content script with imports gets wrapped in an async dynamic-import loader, which would leave `window.fetch` unpatched during early page load. It uses a type-only import so the build still fails if the message names drift.

### Syncing

- **Fast sync** — the popup's main button, once one full sync has finished. It reads your Lists page (one or two requests) and compares each list's member count with the count from the last sync. It then re-reads only the lists that are new or whose count changed, and drops lists you deleted. List renames are picked up too. If one person leaves a list and another joins between syncs, the count stays the same and a fast sync misses it. The popup asks for a full sync when the last one is over a week old.
- **Full sync** — the first sync, and the **Full sync** button in the popup footer. Reads the signed-in user’s lists from X’s `ListsManagementPageTimeline` response, filters records by both flat and nested owner IDs, and falls back to `ListOwnerships` only if that response is unusable. It then walks every list and every page of members. It stages the complete result and commits the cache, names, and sync timestamp together only after everything succeeds.
- **Targeted sync** — automatic. When you add or remove someone from a list in the X UI, the interceptor confirms the mutation and the content script on that tab applies a local membership delta instead of re-reading the list. It repaints that tab at once, and other tabs update from the storage change. A small `userId → handle` index is learned during full sync. If a changed account is not in that index, the extension asks for a manual full sync rather than silently walking a large list.
- **Durable recovery** — changed-list work is persisted, and an interrupted service-worker sync is reported as interrupted instead of leaving the popup stuck on “Running.” The previous cache remains available.
- **Safe cancellation** — cancellation is persisted while a sync is running. Stopping leaves the previous cache intact.

**Export** — the popup's **CSV** and **JSON** buttons download your synced lists and their members. CSV has one row per membership (`list_id, list_name, handle, owned`). Export reads only the local cache and never calls X. In Safari the file downloads from a small ListLens tab, because Safari closes the popup before a download starts.

There is no scheduled background sync. The extension only talks to X when you ask it to, or right after you change a list yourself.

### Where your data lives

Everything stays in `chrome.storage.local` on your machine. Nothing is sent anywhere except to x.com, using the session cookies your browser already has. The cache maps a lowercased handle to a set of **list IDs**; names are resolved at render time from a separate ID→name map. A small user-ID-to-handle index is also kept locally to apply confirmed membership changes without refetching entire lists.

---

## Install

Requires Node `^20.19.0` or `>=22.12.0`.

```bash
npm install
npm test
npm run build
```

Then in Chrome:

1. Open `chrome://extensions`
2. Enable **Developer mode**
3. **Load unpacked** → select the `dist/` folder

For development with hot reload, use `npm run dev` instead of `npm run build`.

### Safari (testing)

1. Run `npm run build`.
2. In Safari, open **Settings → Advanced** and turn on **Show features for web developers**.
3. Allow unsigned extensions when Safari asks (in the **Develop** menu or **Settings → Developer**, depending on the version). Then click **Add Temporary Extension…** and select the `dist/` folder.
4. Open the ListLens popup. If it shows **Allow ListLens on x.com**, click **Allow on x.com** and choose **Always Allow**. Safari does not grant site access at install, as Chrome does.
5. Reload any open x.com tabs, then follow **First run** below.

If Safari does not pick up a rebuild, remove the temporary extension and add it again.

## First run

The extension needs to observe two different X requests before it can sync:

1. Open your **Lists** page so ListLens can learn the `ListsManagementPageTimeline` request.
2. Open any one of your lists so ListLens can learn the `ListMembers` request.

The popup shows which setup step is still missing. It also says when the browser has not allowed ListLens on x.com, or when the request watcher could not run inside the X page. If X changes its internal request format, the popup preserves the previous cache and offers a Reconnect action instead of silently replacing your badges. After upgrading from the older combined-timeline sync, run one successful full sync to replace any previously cached recommendation lists.

After setup, hit **Sync lists**. A full sync can take a few minutes for large lists; progress and the list currently being read are shown, and you can stop it at any point.

## Permissions

| Permission | Why |
|---|---|
| `storage` | Holding the list cache and small sync recovery state locally |
| `cookies` | Reading the `ct0` CSRF token so X accepts API calls |
| `*://*.x.com/*`, `*://*.twitter.com/*` | Running the content script and calling X’s API |

## Known limitations

- **It depends on X’s internals.** The GraphQL payload shape, `data-testid` attributes used to find handles, and the public web bearer token are X implementation details. The parser fails closed when it no longer recognizes a response, but a large enough X redesign will still require an update.
- **X's new web client needs an earlier setup.** In late 2026 X started to move accounts to a new web client. Badges and list changes work in both clients. In the new client, a fresh install cannot finish setup yet, because the Lists page no longer makes the request ListLens learns from. Sync still uses the request IDs learned before.
- **The cache goes stale.** Changes made from another device or the mobile app won’t show until you re-sync. The popup nudges you after a week.
- **Large lists are expensive to re-read during a full sync.** Confirmed add/remove changes are applied locally, but a user not yet present in the `userId → handle` index requires a full sync to establish the mapping.
- **A fast sync can miss a swap.** When one person leaves a list and another joins, the member count does not change. Run a full sync to catch it.
- **Lists you follow are off by default.** The popup lists them under **Lists you follow**. Tick **Include** on a list, then sync, to show it on badges. A person who is only in lists you follow gets an outline badge, and the tooltip marks those lists with “(followed)”. A followed list can be large, so each one you include makes a full sync longer.
- **Safari is less tested than Chrome.** Safari asks for site access per site, may stop the background worker during a long sync (the popup then reports the sync as interrupted), and is known to leave some cookies off extension requests ([WebKit bug 260676](https://bugs.webkit.org/show_bug.cgi?id=260676)). When X rejects a request, the popup shows X's own error code, such as 353 for a missing CSRF cookie.

## Project layout

```text
src/
  background.ts   service worker: API calls, sync, recovery, cache
  content.ts      badge rendering + page↔worker bridge
  dom-badge.ts    safe handle extraction and label formatting
  intercept.ts    MAIN-world fetch/XHR observation
  popup.ts        popup UI and recovery states
  shared.ts       messages, validation, and persisted types
  sync-state.ts   sync state transitions
  x-api.ts        strict X response parsers and cache helpers
  list-ownership.ts owned-list response parser
  abortable.ts    abortable waits and cancellation helpers
  badge.css       injected badge + tooltip styles
  index.css       Tailwind entry for the popup
index.html        popup markup
manifest.config.ts
public/           extension action icons
```

Built with Vite, stable CRXJS, Tailwind CSS v4, TypeScript, and Vitest.

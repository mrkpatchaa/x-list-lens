// Runs in the MAIN world so it can see X's own fetch/XHR traffic.
//
// Deliberately has NO runtime imports: a content script with imports gets wrapped
// in an async dynamic-import loader, which would leave window.fetch unpatched for
// the first moments of page load. The type-only import below is fully erased but
// still fails the build if these names drift from shared.ts.
import type { HOOKS_ATTR as SharedHooksAttr, MSG } from './shared';

const QUERY_HARVESTED: typeof MSG.QUERY_HARVESTED = 'X_QUERY_HARVESTED';
const LIST_MUTATION: typeof MSG.LIST_MUTATION = 'X_LIST_MUTATION';

const HOOKS_ATTR: typeof SharedHooksAttr = 'data-listlens-hooks';
const INSTALLED = Symbol.for('listlens.intercept');

const HARVEST_OPERATIONS = ['ListOwnerships', 'ListsManagementPageTimeline', 'ListMembers', 'ListAddMember', 'ListRemoveMember'];
// The old client calls x.com/i/api/graphql/<id>/<name>. The new client (late
// 2026) calls api.x.com/graphql/<id>/<name>, with other operation names.
const GRAPHQL_RE = /\/i\/api\/graphql\/([^/?]+)\/([A-Za-z0-9_]+)/;
const NEW_GRAPHQL_RE = /^https:\/\/api\.(?:x|twitter)\.com\/graphql\/([^/?]+)\/([A-Za-z0-9_]+)/;
const MUTATION_ACTIONS: Record<string, 'add' | 'remove'> = {
    ListAddMember: 'add',
    ListRemoveMember: 'remove',
    ListMemberAdd: 'add',
    setListMembershipRemoveMutation: 'remove',
};
// The new client's mutation replies never name the user, but the page has
// already loaded them (timelines, profiles, list members). Remember who is who.
const MAX_KNOWN_USERS = 2000;
const knownUsers = new Map<string, string>();
const QUERY_ID_RE = /^[A-Za-z0-9_-]{1,128}$/;
const ID_RE = /^\d{1,32}$/;
const HANDLE_RE = /^[A-Za-z0-9_]{1,15}$/;

// Remember what we already reported so we don't postMessage on every GraphQL call.
const harvested = new Map<string, string>();
const xhrUrls = new WeakMap<XMLHttpRequest, string>();

function postToPage(message: unknown) {
    window.postMessage(message, window.location.origin);
}

function operationNameFromUrl(url: string): { queryId: string; operationName: string; newClient: boolean } | undefined {
    const match = url.match(GRAPHQL_RE);
    if (match) return { queryId: match[1], operationName: match[2], newClient: false };
    const next = url.match(NEW_GRAPHQL_RE);
    return next ? { queryId: next[1], operationName: next[2], newClient: true } : undefined;
}

function harvestQueryId(url: string) {
    const operation = operationNameFromUrl(url);
    // Sync calls the old endpoints, so only their query IDs are useful.
    if (operation?.newClient) return;
    if (!operation || !QUERY_ID_RE.test(operation.queryId)) return;
    if (!HARVEST_OPERATIONS.includes(operation.operationName)) return;
    if (harvested.get(operation.operationName) === operation.queryId) return;

    harvested.set(operation.operationName, operation.queryId);
    console.log(`[ListLens:Intercept] Harvested operationName: "${operation.operationName}"`);
    postToPage({
        type: QUERY_HARVESTED,
        payload: { operationName: operation.operationName, queryId: operation.queryId },
    });
}

function mutationAction(url: string) {
    const operation = operationNameFromUrl(url);
    return operation && Object.hasOwn(MUTATION_ACTIONS, operation.operationName) ? MUTATION_ACTIONS[operation.operationName] : undefined;
}

function isGraphQL(url: string) {
    return operationNameFromUrl(url) !== undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isSuccessfulGraphQLPayload(value: unknown): boolean {
    if (!isRecord(value)) return false;
    if (Array.isArray(value.errors) && value.errors.length > 0) return 'data' in value;
    return true;
}

function findHandleForUser(value: unknown, userId: string, state = { count: 0 }): string | undefined {
    if (state.count++ >= 10_000) return undefined;
    if (Array.isArray(value)) {
        for (const item of value) {
            const handle = findHandleForUser(item, userId, state);
            if (handle) return handle;
        }
        return undefined;
    }
    if (!isRecord(value)) return undefined;

    const candidateId = value.rest_id ?? value.id_str ?? (isRecord(value.legacy) ? value.legacy.id_str : undefined);
    if (candidateId === userId) {
        const candidate = value.screen_name
            ?? (isRecord(value.core) ? value.core.screen_name : undefined)
            ?? (isRecord(value.legacy) ? value.legacy.screen_name : undefined);
        if (typeof candidate === 'string' && HANDLE_RE.test(candidate)) return candidate.toLowerCase();
    }

    for (const child of Object.values(value)) {
        const handle = findHandleForUser(child, userId, state);
        if (handle) return handle;
    }
    return undefined;
}

// Record every { rest_id, core.screen_name } user object in a reply, within a
// node budget. Oldest entries go first once the map is full.
function learnUsers(value: unknown, state = { count: 0 }) {
    if (state.count++ >= 20_000) return;
    if (Array.isArray(value)) {
        for (const item of value) learnUsers(item, state);
        return;
    }
    if (!isRecord(value)) return;
    const id = value.rest_id;
    const handle = isRecord(value.core) ? value.core.screen_name : undefined;
    if (typeof id === 'string' && ID_RE.test(id) && typeof handle === 'string' && HANDLE_RE.test(handle)) {
        knownUsers.delete(id);
        knownUsers.set(id, handle.toLowerCase());
        if (knownUsers.size > MAX_KNOWN_USERS) knownUsers.delete(knownUsers.keys().next().value!);
    }
    for (const child of Object.values(value)) learnUsers(child, state);
}

// Announce the mutation only once the request and GraphQL payload have actually
// succeeded, so the background can apply a local membership delta.
function emitMutation(url: string, body: unknown, responseBody: unknown) {
    try {
        const parsed = typeof body === 'string' ? JSON.parse(body) : body;
        if (!isSuccessfulGraphQLPayload(responseBody) || !isRecord(parsed) || !isRecord(parsed.variables)) return;

        const listId = String(parsed.variables.listId || '');
        const userId = String(parsed.variables.userId || '');
        if (!ID_RE.test(listId) || !ID_RE.test(userId)) return;

        const action = mutationAction(url);
        if (!action) return;
        const handle = findHandleForUser(responseBody, userId) ?? knownUsers.get(userId);
        console.log(`[ListLens:Intercept] Mutation committed -> Action: ${action}, List ID: ${listId}`);
        postToPage({
            type: LIST_MUTATION,
            payload: { userId, listId, action, ...(handle ? { handle } : {}) },
        });
    } catch (error) {
        console.error('[ListLens:Intercept] Failed to parse mutation response:', error);
    }
}

// Never let our bookkeeping break the page's own request.
function safely(fn: () => void) {
    try { fn(); } catch (error) { console.error('[ListLens:Intercept]', error); }
}

// Tell the content script which world we run in. The DOM is shared by both
// worlds, but only an isolated content script can see its extension's runtime
// ID. A browser that ignores `world: "MAIN"` runs us isolated, where patching
// fetch sees none of X's requests.
const runtimeId = (globalThis as { chrome?: { runtime?: { id?: string } } }).chrome?.runtime?.id;
document.documentElement?.setAttribute(HOOKS_ATTR, runtimeId ? 'isolated' : 'main');

const globalState = window as unknown as Record<symbol, boolean>;
const alreadyInstalled = globalState[INSTALLED] === true;
globalState[INSTALLED] = true;

// Guard against a second copy (for example, a fallback injection) wrapping
// fetch twice and reporting every request twice.
function installHooks() {
    const originalFetch = window.fetch;
    window.fetch = function (input: RequestInfo | URL, init?: RequestInit) {
        let body: unknown = null;
        let watch = false;

        safely(() => {
            const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
            harvestQueryId(url);
            if (!isGraphQL(url)) return;

            watch = true;
            if (!mutationAction(url)) return;
            // Read the body before handing the Request to fetch; fetch consumes it.
            body = init?.body ?? (input instanceof Request ? input.clone().text() : null);
        });

        const response = originalFetch.call(window, input, init);

        if (watch) {
            const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
            // Clone in the first reaction to the response: X reads the body as
            // soon as its own await resumes, and a read body cannot be cloned.
            const copy = response.then((resolved) => resolved.clone());
            Promise.all([copy, body])
                .then(async ([resolvedResponse, resolvedBody]) => {
                    if (!resolvedResponse.ok) return;
                    const json = await resolvedResponse.json();
                    if (mutationAction(url)) emitMutation(url, resolvedBody, json);
                    else learnUsers(json);
                })
                .catch(() => { /* network or non-JSON response - nothing changed */ });
        }

        return response;
    };

    const originalOpen = XMLHttpRequest.prototype.open;
    const originalSend = XMLHttpRequest.prototype.send;

    XMLHttpRequest.prototype.open = function (method: string, url: string | URL, ...rest: any[]) {
        xhrUrls.set(this, typeof url === 'string' ? url : url.toString());
        return originalOpen.apply(this, [method, url, ...rest] as any);
    };

    XMLHttpRequest.prototype.send = function (body?: Document | XMLHttpRequestBodyInit | null) {
        safely(() => {
            const url = xhrUrls.get(this) || '';
            if (!url) return;

            harvestQueryId(url);
            if (!isGraphQL(url)) return;

            this.addEventListener('loadend', () => {
                if (this.status < 200 || this.status >= 300) return;
                try {
                    // responseText throws when X asks for responseType 'json'.
                    const responseBody = this.responseType === 'json' ? this.response : JSON.parse(this.responseText);
                    if (mutationAction(url)) emitMutation(url, body, responseBody);
                    else learnUsers(responseBody);
                } catch {
                    // A non-JSON response is not proof that the mutation succeeded.
                }
            }, { once: true });
        });

        return originalSend.apply(this, [body] as any);
    };

    console.log('[ListLens:Intercept] Fetch and XHR hooks installed.');
}

if (!alreadyInstalled) installHooks();

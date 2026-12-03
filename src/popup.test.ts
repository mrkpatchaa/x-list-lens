import { readFileSync } from 'node:fs'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { MSG } from './shared'

function installChromeMock(
    queryIds: Record<string, string> = { 'queryId:ListsManagementPageTimeline': 'lists-query' },
    overrides: Record<string, unknown> = {},
    workerRunning = true,
) {
    const storage: Record<string, unknown> = {
        listCache: {},
        listMeta: {},
        syncState: { status: 'idle' },
        ...overrides,
        ...queryIds,
    }

    const chromeMock = {
        storage: {
            local: {
                get: vi.fn(async (keys: string[] | null) => {
                    const requested = keys || Object.keys(storage);
                    return Object.fromEntries(requested.filter((key) => key in storage).map((key) => [key, storage[key]]));
                }),
                set: vi.fn(async (values: Record<string, unknown>) => Object.assign(storage, values)),
            },
            onChanged: { addListener: vi.fn() },
        },
        runtime: {
            sendMessage: vi.fn(async (message: { type: string }) => (
                message.type === MSG.SYNC_STATUS ? { running: workerRunning } : { status: 'started' }
            )),
        },
        tabs: {
            create: vi.fn(async () => undefined),
        },
    }

    vi.stubGlobal('chrome', chromeMock)
    return chromeMock
}

describe('popup states', () => {
    beforeEach(async () => {
        vi.resetModules();
        const html = readFileSync('index.html', 'utf8');
        const parsed = new DOMParser().parseFromString(html, 'text/html');
        document.body.innerHTML = parsed.body.innerHTML;
        installChromeMock();
        await new Promise((resolve) => setTimeout(resolve, 0));
    });

    it('starts in setup mode when a required query has not been harvested', async () => {
        await import('./popup');
        await vi.waitFor(() => expect(document.getElementById('syncBtn')?.hasAttribute('disabled')).toBe(true));

        expect(document.getElementById('setupNotice')?.classList.contains('hidden')).toBe(false);
        expect(document.getElementById('setupTitle')?.textContent).toBe('Open one of your lists');
        expect(document.getElementById('openListsBtn')?.textContent).toContain('Open Lists on X');
    });

    it('shows list names and filters the list directory', async () => {
        vi.resetModules();
        installChromeMock({
            'queryId:ListsManagementPageTimeline': 'lists-query',
            'queryId:ListMembers': 'members-query',
        }, {
            listCache: { alice: ['1'], bob: ['1', '2'] },
            listMeta: { '1': 'Design', '2': 'Coding' },
        });
        await import('./popup');
        await vi.waitFor(() => expect(document.getElementById('listsList')?.textContent).toContain('Design'));

        const listText = document.getElementById('listsList')?.textContent || '';
        expect(listText).toContain('2 people');
        expect(listText).toContain('1 person');

        const designToggle = Array.from(document.querySelectorAll('#listsList button'))
            .find((button) => button.textContent?.includes('Design')) as HTMLButtonElement;
        designToggle.click();
        await vi.waitFor(() => expect(document.getElementById('listsList')?.textContent).toContain('@alice'));

        const search = document.getElementById('listsSearch') as HTMLInputElement;
        search.value = 'cod';
        search.dispatchEvent(new Event('input', { bubbles: true }));
        await vi.waitFor(() => expect(document.getElementById('listsList')?.textContent).toContain('Coding'));
        expect(document.getElementById('listsList')?.textContent).not.toContain('Design');
        expect(document.getElementById('peopleGroup')?.classList.contains('hidden')).toBe(true);
    });

    it('finds people by handle and opens their profile', async () => {
        vi.resetModules();
        const chromeMock = installChromeMock({
            'queryId:ListsManagementPageTimeline': 'lists-query',
            'queryId:ListMembers': 'members-query',
        }, {
            listCache: { alice: ['1'], malika: ['1', '2'], bob: ['2'], ghost: ['9'] },
            listMeta: { '1': 'Design', '2': 'Coding' },
        });
        vi.stubGlobal('close', vi.fn());
        await import('./popup');
        await vi.waitFor(() => expect(document.getElementById('listsList')?.textContent).toContain('Design'));

        const search = document.getElementById('listsSearch') as HTMLInputElement;
        search.value = '@ali';
        search.dispatchEvent(new Event('input', { bubbles: true }));
        await vi.waitFor(() => expect(document.getElementById('peopleGroup')?.classList.contains('hidden')).toBe(false));

        const rows = Array.from(document.querySelectorAll<HTMLButtonElement>('#peopleList button'));
        // A handle that starts with the query comes first. No list matches '@ali'.
        expect(rows.map((row) => row.textContent)).toEqual(['@aliceDesign', '@malikaCoding, Design']);
        expect(document.getElementById('listsEmpty')?.hidden).toBe(true);

        rows[0].click();
        expect(chromeMock.tabs.create).toHaveBeenCalledWith({ url: 'https://x.com/alice' });

        // A lone '@' lists nobody, and a person with no named list never shows.
        search.value = 'gho';
        search.dispatchEvent(new Event('input', { bubbles: true }));
        await vi.waitFor(() => expect(document.getElementById('peopleGroup')?.classList.contains('hidden')).toBe(true));
        expect(document.getElementById('listsEmpty')?.textContent).toBe('No lists or people match that search.');
        search.value = '@';
        search.dispatchEvent(new Event('input', { bubbles: true }));
        await vi.waitFor(() => expect(document.getElementById('peopleList')?.children.length).toBe(0));
    });

    it('sends a cancellation request while a sync is running', async () => {
        vi.resetModules();
        const chromeMock = installChromeMock({
            'queryId:ListsManagementPageTimeline': 'lists-query',
            'queryId:ListMembers': 'members-query',
        }, {
            syncState: { status: 'running', done: 1, total: 3, list: 'Design' },
        });
        await import('./popup');
        await vi.waitFor(() => expect(document.getElementById('cancelBtn')?.classList.contains('hidden')).toBe(false));

        const cancel = document.getElementById('cancelBtn') as HTMLButtonElement;
        expect(cancel.disabled).toBe(false);
        cancel.click();

        await vi.waitFor(() => expect(chromeMock.runtime.sendMessage).toHaveBeenCalledWith({ type: MSG.CANCEL_SYNC }));
        expect(document.getElementById('progressLabel')?.textContent).toBe('Stopping…');
        expect(cancel.disabled).toBe(true);
    })

    it('reports a sync as interrupted when the worker restarted mid-sync', async () => {
        vi.resetModules();
        installChromeMock({
            'queryId:ListsManagementPageTimeline': 'lists-query',
            'queryId:ListMembers': 'members-query',
        }, {
            syncState: { status: 'running', done: 1, total: 3, list: 'Design' },
        }, false);
        await import('./popup');
        await vi.waitFor(() => expect(document.getElementById('errorMsg')?.textContent)
            .toContain('background service restarted'));

        expect(document.getElementById('cancelBtn')?.classList.contains('hidden')).toBe(true);
        expect(document.getElementById('syncLabel')?.textContent).toBe('Try again');
    });

    it('enables syncing after both required queries are present', async () => {
        vi.resetModules();
        installChromeMock({
            'queryId:ListsManagementPageTimeline': 'lists-query',
            'queryId:ListMembers': 'members-query',
        });
        await import('./popup');
        await vi.waitFor(() => expect(document.getElementById('syncBtn')?.hasAttribute('disabled')).toBe(false));

        expect(document.getElementById('setupNotice')?.classList.contains('hidden')).toBe(true);
        expect(document.getElementById('statusBadge')?.textContent).toBe('Ready');
    });

    it('sends a fast sync from the main button once a full sync exists', async () => {
        vi.resetModules();
        const chromeMock = installChromeMock({
            'queryId:ListsManagementPageTimeline': 'lists-query',
            'queryId:ListMembers': 'members-query',
        }, { lastSync: Date.now(), lastFullSync: Date.now() });
        await import('./popup');
        await vi.waitFor(() => expect(document.getElementById('syncBtn')?.hasAttribute('disabled')).toBe(false));

        (document.getElementById('syncBtn') as HTMLButtonElement).click();
        await vi.waitFor(() => expect(chromeMock.runtime.sendMessage).toHaveBeenCalledWith({ type: MSG.START_SYNC, mode: 'fast' }));
    });

    it('sends a full sync from the footer button', async () => {
        vi.resetModules();
        const chromeMock = installChromeMock({
            'queryId:ListsManagementPageTimeline': 'lists-query',
            'queryId:ListMembers': 'members-query',
        }, { lastSync: Date.now(), lastFullSync: Date.now() });
        await import('./popup');
        const fullSync = document.getElementById('fullSyncBtn') as HTMLButtonElement;
        await vi.waitFor(() => expect(fullSync.disabled).toBe(false));

        fullSync.click();
        await vi.waitFor(() => expect(chromeMock.runtime.sendMessage).toHaveBeenCalledWith({ type: MSG.START_SYNC, mode: 'full' }));
    });
});

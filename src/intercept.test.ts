import { afterEach, describe, expect, it, vi } from 'vitest'
import { MSG } from './shared'

// Shapes recorded from X's new web client on 3 Dec 2026.
const API = 'https://api.x.com/graphql'
const user = (restId: string, handle: string) => ({ rest_id: restId, core: { screen_name: handle } })
const responses: Record<string, unknown> = {
    HomeTimeline: { data: { home: { instructions: [{ entries: [{ content: { user_results: { result: user('42', 'Alice') } } }] }] } } },
    ListMemberAdd: { data: { list_member_add_v4: { __typename: 'List' } } },
    setListMembershipRemoveMutation: { data: { list_member_remove_v3: { __typename: 'List', id: 'TGlzdDox' } } },
}

function mutationBody(listId: string, userId: string) {
    return JSON.stringify({ queryId: 'abc', variables: { listId, userId } })
}

async function loadInterceptor() {
    vi.resetModules()
    delete (window as unknown as Record<symbol, unknown>)[Symbol.for('listlens.intercept')]
    window.fetch = vi.fn(async (input: RequestInfo | URL) => {
        const operation = String(input).split('?')[0].split('/').pop()!
        return new Response(JSON.stringify(responses[operation] ?? {}), { status: 200, headers: { 'content-type': 'application/json' } })
    }) as typeof fetch
    await import('./intercept')
}

function collectMutations() {
    const seen: unknown[] = []
    const listener = (event: MessageEvent) => {
        if (event.data?.type === MSG.LIST_MUTATION) seen.push(event.data.payload)
    }
    window.addEventListener('message', listener)
    return { seen, stop: () => window.removeEventListener('message', listener) }
}

describe('interceptor in the new X client', () => {
    afterEach(() => vi.unstubAllGlobals())

    it('reports add and remove on api.x.com with the handle learned from an earlier response', async () => {
        await loadInterceptor()
        const { seen, stop } = collectMutations()

        // Like X, read each body as soon as the response arrives.
        const call = async (url: string, init?: RequestInit) => (await window.fetch(url, init)).json()
        await call(`${API}/q1/HomeTimeline?variables=%7B%7D`)
        await call(`${API}/q2/ListMemberAdd`, { method: 'POST', body: mutationBody('7', '42') })
        await call(`${API}/q3/setListMembershipRemoveMutation`, { method: 'POST', body: mutationBody('7', '42') })
        // An unknown user still reports the change, without a handle.
        await call(`${API}/q2/ListMemberAdd`, { method: 'POST', body: mutationBody('7', '99') })

        await vi.waitFor(() => expect(seen).toHaveLength(3))
        expect(seen).toEqual([
            { userId: '42', listId: '7', action: 'add', handle: 'alice' },
            { userId: '42', listId: '7', action: 'remove', handle: 'alice' },
            { userId: '99', listId: '7', action: 'add' },
        ])
        stop()
    })
})

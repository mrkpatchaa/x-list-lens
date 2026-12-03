import { describe, expect, it } from 'vitest'
import { BADGE_TARGET_SELECTOR, badgeKind, findHandle, findHandleForUserId, findProfileHeader, formatListNames, getProfileHandleFromPath, getSelfHandle } from './dom-badge'

describe('badge target selection', () => {
    it('includes the profile header used above the feed', () => {
        document.body.innerHTML = '<div data-testid="UserProfileHeader_Items"><a href="/alice"><span>@alice</span></a></div>'

        const header = document.querySelector(BADGE_TARGET_SELECTOR) as HTMLElement
        expect(header).not.toBeNull()
        expect(findHandle(header)?.handle).toBe('alice')
    })
})

// Shapes recorded from X's new web client on 3 Dec 2026: no data-testid, the
// handle sits in a > span[dir], and a quoted post is a nested article.
describe('new X client', () => {
    const handleLink = (handle: string) => `<span><a href="/${handle}"><span dir="ltr">@${handle}</span></a></span>`

    it('finds the author of a post, of its quoted post and of a user cell, never a mention', () => {
        document.body.innerHTML = `
            <main>
                <article id="post">
                    <a href="/alice"><div><img alt=""></div></a>
                    <a href="/alice"><div dir="ltr"><span>Alice</span></div></a>
                    ${handleLink('alice')}
                    <a href="/alice/status/1">2h</a>
                    <div>Hello ${handleLink('mentioned')}</div>
                    <article id="quote">${handleLink('bob')}<a href="/bob/status/2">1d</a></article>
                </article>
                <ul><li id="cell">${handleLink('carol')}<div>Bio with ${handleLink('biomention')}</div></li></ul>
            </main>
        `
        const targets = Array.from(document.querySelectorAll<HTMLElement>(BADGE_TARGET_SELECTOR)).map((el) => el.id)
        expect(targets).toEqual(['post', 'quote', 'cell'])

        expect(findHandle(document.getElementById('post')!)?.handle).toBe('alice')
        expect(findHandle(document.getElementById('quote')!)?.handle).toBe('bob')
        expect(findHandle(document.getElementById('cell')!)?.handle).toBe('carol')

        // A post whose author link has not rendered yet must not borrow a handle from its quoted post.
        document.getElementById('post')!.querySelector(':scope > span')!.remove()
        document.getElementById('post')!.querySelector(':scope > div')!.remove()
        expect(findHandle(document.getElementById('post')!)).toBeNull()
    })

    it('finds the unlinked profile header handle for the current profile only', () => {
        document.body.innerHTML = `
            <main>
                <div><h1>Alice</h1><div><div id="header"><span><span>@alice</span></span></div></div></div>
                <article>${handleLink('alice')}</article>
            </main>
        `
        const header = findProfileHeader(document, 'alice')
        expect(header?.id).toBe('header')
        expect(findHandle(header!, 'alice')?.handle).toBe('alice')

        // The handle keeps its own case on the page, and the path is lowercased.
        header!.querySelector('span span')!.textContent = '@Alice'
        expect(findProfileHeader(document, 'alice')?.id).toBe('header')
        expect(findHandle(header!, 'alice')?.handle).toBe('alice')
        expect(findProfileHeader(document, 'bob')).toBeNull()
    })

    it('reads your own handle from the Profile link in the side nav', () => {
        document.body.innerHTML = '<nav><a href="/home" aria-label="Home"></a><a href="/Alice" aria-label="Profile"></a></nav>'
        expect(getSelfHandle(document)).toBe('alice')
    })
})

describe('findHandle', () => {
    it('accepts a canonical X profile link and ignores display-name text', () => {
        document.body.innerHTML = `
            <div data-testid="UserName">
                <div data-testid="User-Name">
                    <span>@not-the-handle</span>
                    <a href="/alice"><span>@Alice</span></a>
                </div>
            </div>
        `

        expect(findHandle(document.querySelector('[data-testid="UserName"]') as HTMLElement))
            .toMatchObject({ handle: 'alice' })
    })

    it('rejects an unlinked handle until the profile link is rendered', () => {
        document.body.innerHTML = '<div data-testid="UserName"><span>@alice</span></div>'
        expect(findHandle(document.querySelector('[data-testid="UserName"]') as HTMLElement)).toBeNull()
    })

    it('uses the profile route when the UserName block is not linked', () => {
        document.body.innerHTML = '<div data-testid="UserName"><span>@thecodinglove</span></div>'
        const name = document.querySelector('[data-testid="UserName"]') as HTMLElement

        expect(getProfileHandleFromPath('/thecodinglove')).toBe('thecodinglove')
        expect(findHandle(name, getProfileHandleFromPath('/thecodinglove'))).toMatchObject({ handle: 'thecodinglove' })
    })

    it('rejects a linked route that is not a profile handle', () => {
        document.body.innerHTML = '<div data-testid="UserName"><a href="/i/lists"><span>@alice</span></a></div>'
        expect(findHandle(document.querySelector('[data-testid="UserName"]') as HTMLElement)).toBeNull()
    })
})

describe('formatListNames', () => {
    it('uses display names and falls back safely to IDs', () => {
        expect(formatListNames(['1', '2'], { '1': 'Design' })).toBe('Design, 2')
    })
})

describe('findHandleForUserId', () => {
    it('reads the handle from the follow button that carries the user ID', () => {
        document.body.innerHTML = `
            <button data-testid="98808847-follow" aria-label="Follow @someone_else"></button>
            <button data-testid="10141756581996134400-follow" aria-label="Follow @longer_id"></button>
            <button data-testid="1014175658199613440-unfollow" aria-label="Following @SantoshYadavDev"></button>`

        expect(findHandleForUserId(document, '1014175658199613440')).toBe('santoshyadavdev')
        expect(findHandleForUserId(document, '42')).toBeUndefined()
    })
})

describe('badgeKind', () => {
    it('marks unlisted people but never you, and never before a sync', () => {
        const o = { selfHandle: 'mrk', showUnlisted: true, synced: true }
        expect(badgeKind('alice', undefined, o)).toBe('unlisted')
        expect(badgeKind('alice', [], o)).toBe('unlisted')
        expect(badgeKind('alice', ['1'], o)).toBe('listed')
        expect(badgeKind('mrk', undefined, o)).toBe('none')
        expect(badgeKind('alice', undefined, { ...o, synced: false })).toBe('none')
        expect(badgeKind('alice', undefined, { ...o, showUnlisted: false })).toBe('none')
    })

    it('reads your own handle from the profile link in any case', () => {
        document.body.innerHTML = '<a data-testid="AppTabBar_Profile_Link" href="/MrK"></a>'
        expect(getSelfHandle(document, 'stored')).toBe('mrk')
        document.body.innerHTML = ''
        expect(getSelfHandle(document, 'Stored_One')).toBe('stored_one')
        expect(getSelfHandle(document)).toBeUndefined()
    })

    it('tells lists you follow apart from your own', () => {
        const o = { selfHandle: 'mrk', showUnlisted: false, synced: true, followedIds: new Set(['5001']) }
        expect(badgeKind('bob', ['5001'], o)).toBe('followed')
        expect(badgeKind('bob', ['5001', '1'], o)).toBe('listed')
    })
})

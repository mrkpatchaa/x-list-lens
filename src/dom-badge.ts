export type FoundHandle = {
    handle: string;
    span: HTMLSpanElement;
    link: HTMLAnchorElement | null;
}

// The old client marks targets with data-testid. The new client (late 2026)
// has none: a post is an <article> and a user cell is an <li> in <main>.
export const BADGE_TARGET_SELECTOR = '[data-testid="tweet"], [data-testid="UserName"], [data-testid="UserCell"], [data-testid="UserProfileHeader_Items"], main article, main li';
export const PROFILE_HEADER_SELECTOR = '[data-testid="UserProfileHeader_Items"]';

const HANDLE_RE = /^@[A-Za-z0-9_]{1,15}$/;

function profileHandleFromHref(href: string | null): string | undefined {
    if (!href) return undefined;
    try {
        const path = new URL(href, 'https://x.com').pathname.split('/').filter(Boolean)[0];
        if (!path) return undefined;
        const decoded = decodeURIComponent(path).toLowerCase();
        return /^[a-z0-9_]{1,15}$/.test(decoded) ? decoded : undefined;
    } catch {
        return undefined;
    }
}

export function getProfileHandleFromPath(pathname: string): string | undefined {
    const match = pathname.match(/^\/([A-Za-z0-9_]{1,15})(?:\/|$)/);
    return match?.[1]?.toLowerCase();
}

export function findHandle(node: HTMLElement, fallbackHandle?: string): FoundHandle | null {
    const scope = node.matches('[data-testid="User-Name"]')
        ? node
        : node.querySelector('[data-testid="User-Name"]') || node;

    // A quoted post is a nested article with its own badge: never borrow its handle.
    const ownArticle = node.tagName === 'ARTICLE' ? node : null;
    for (const span of Array.from(scope.querySelectorAll('span'))) {
        if (ownArticle && span.closest('article') !== ownArticle) continue;
        const text = span.textContent?.trim();
        if (!text || !HANDLE_RE.test(text)) continue;

        const link = span.closest('a');
        const linkedHandle = profileHandleFromHref(link?.getAttribute('href') || null);
        const handle = text.slice(1).toLowerCase();
        if (!link || linkedHandle !== handle) continue;

        return { handle, span, link };
    }

    if (fallbackHandle) {
        const fallbackText = `@${fallbackHandle}`;
        const fallbackSpan = Array.from(scope.querySelectorAll('span')).find((span) => span.textContent?.trim().toLowerCase() === fallbackText);
        if (fallbackSpan) {
            const link = fallbackSpan.closest('a');
            return {
                handle: fallbackHandle,
                span: fallbackSpan,
                link: link && profileHandleFromHref(link.getAttribute('href')) === fallbackHandle ? link : null,
            };
        }
    }

    return null;
}

export function formatListNames(listIds: string[], listMeta: Record<string, string>): string {
    return listIds.map((id) => listMeta[id] || id).join(', ');
}

// The new client's profile header shows the handle as plain text, outside any
// post or user cell. Its parent is the badge target for that page.
export function findProfileHeader(root: ParentNode, handle: string): HTMLElement | null {
    const text = `@${handle}`;
    for (const span of Array.from(root.querySelectorAll('main span'))) {
        if (span.closest('article, li, a') || span.textContent?.trim().toLowerCase() !== text) continue;
        if (span.querySelector('span')) continue;
        return span.parentElement?.parentElement ?? null;
    }
    return null;
}

const USER_ID_RE = /^\d{1,32}$/;
const LABEL_HANDLE_RE = /@([A-Za-z0-9_]{1,15})(?![A-Za-z0-9_])/;

// X's follow buttons carry both the user ID and the handle:
// data-testid="<userId>-follow" (or -unfollow) and aria-label="Follow @handle".
// Used when a list change names a user that the local index does not know yet.
export function findHandleForUserId(root: ParentNode, userId: string): string | undefined {
    if (!USER_ID_RE.test(userId)) return undefined;
    for (const button of Array.from(root.querySelectorAll(`[data-testid^="${userId}-"]`))) {
        const testId = button.getAttribute('data-testid') || '';
        if (testId !== `${userId}-follow` && testId !== `${userId}-unfollow`) continue;
        const match = button.getAttribute('aria-label')?.match(LABEL_HANDLE_RE);
        if (match) return match[1].toLowerCase();
    }
    return undefined;
}

// Your own account never gets the "not in any list" marker. X's side nav links
// to your profile; the handle saved at sync time covers pages without it.
export function getSelfHandle(root: ParentNode, stored?: string): string | undefined {
    const href = root.querySelector('a[data-testid="AppTabBar_Profile_Link"]')?.getAttribute('href')
        || root.querySelector('nav a[aria-label="Profile"]')?.getAttribute('href')
        || null;
    return profileHandleFromHref(href) ?? (stored && /^[A-Za-z0-9_]{1,15}$/.test(stored) ? stored.toLowerCase() : undefined);
}

// 'followed': every list the person is in is one you follow, not one you own.
export type BadgeKind = 'none' | 'listed' | 'followed' | 'unlisted';

export function badgeKind(
    handle: string,
    lists: string[] | undefined,
    opts: { selfHandle?: string; showUnlisted: boolean; synced: boolean; followedIds?: Set<string> },
): BadgeKind {
    if (lists && lists.length > 0) {
        return opts.followedIds && lists.every((id) => opts.followedIds!.has(id)) ? 'followed' : 'listed';
    }
    // Before a first sync, "in no list" is not known yet.
    if (!opts.showUnlisted || !opts.synced || handle === opts.selfHandle) return 'none';
    return 'unlisted';
}

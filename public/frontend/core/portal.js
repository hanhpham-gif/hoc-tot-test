// Each portal uses a distinct API path and HttpOnly cookie in the same browser.
const pathname = typeof window === 'undefined' ? '' : window.location?.pathname || '';
export const workspaceRoot = pathname.match(/^\/w\/[a-f0-9]{32}(?=\/)/)?.[0] || '';
export const workspacePrefix = pathname.match(/^\/w\/[a-f0-9]{32}(?:\/s\/[a-f0-9]{32})?(?=\/)/)?.[0] || '';
export const portal = pathname.slice(workspacePrefix.length).match(/^\/(teacher|student|rater)(?:\/|$)/)?.[1] || null;
export function portalURL(path) {
  return portal && path.startsWith('/api/') ? `${workspacePrefix}/${portal}${path}` : path;
}
export const portalHome = portal ? `${workspacePrefix}/${portal}/` : '/';

export const workspaceURL=path=>workspacePrefix+path;

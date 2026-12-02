export function toOriginPattern(url: string): string | null {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    return `${parsed.origin}/*`;
  } catch {
    return null;
  }
}

export function isRestrictedBrowserUrl(url: string | undefined): boolean {
  if (!url) return true;
  return (
    url.startsWith('chrome://') ||
    url.startsWith('chrome-extension://') ||
    url.startsWith('edge://') ||
    url.startsWith('brave://') ||
    url.startsWith('about:') ||
    url.startsWith('view-source:') ||
    url.startsWith('https://chrome.google.com/webstore') ||
    url.startsWith('https://chromewebstore.google.com')
  );
}

export async function hasOriginPermission(url: string): Promise<boolean> {
  const originPattern = toOriginPattern(url);
  if (!originPattern) return false;
  try {
    return await chrome.permissions.contains({ origins: [originPattern] });
  } catch {
    return false;
  }
}

export async function requestOriginPermission(url: string): Promise<boolean> {
  const originPattern = toOriginPattern(url);
  if (!originPattern) return false;
  return chrome.permissions.request({ origins: [originPattern] });
}

export async function getGrantedPermissionsSummary(): Promise<{
  permissions: string[];
  origins: string[];
}> {
  try {
    const all = await chrome.permissions.getAll();
    return {
      permissions: all.permissions ?? [],
      origins: all.origins ?? [],
    };
  } catch {
    return { permissions: [], origins: [] };
  }
}

export async function revokeOriginPermission(originPattern: string): Promise<boolean> {
  try {
    return await chrome.permissions.remove({ origins: [originPattern] });
  } catch {
    return false;
  }
}

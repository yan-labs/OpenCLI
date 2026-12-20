// Older extensions persisted one marker per profile. Its exact URL is the only
// durable evidence that a restored idle page belongs to OpenCLI.
const KEY = 'opencli_idle_interactive_v1';

export async function removeIdleInteractivePlaceholder(isLeased: (tabId: number) => boolean): Promise<void> {
  const data = await chrome.storage.local.get(KEY);
  const token = data[KEY];
  if (typeof token !== 'string' || !/^[a-f0-9-]{36}$/.test(token)) return;
  const url = `${chrome.runtime.getURL('idle.html')}#${token}`;
  const matches = (await chrome.tabs.query({})).filter(tab => tab.url === url);
  // A duplicated marker may have been restored from a saved group.
  if (matches.length !== 1) return;
  const tab = matches[0];
  if (tab.id === undefined || tab.incognito || tab.pendingUrl || isLeased(tab.id)) return;
  const window = await chrome.windows.get(tab.windowId);
  if (window.incognito || window.type !== 'normal') return;
  const [current, ...others] = await chrome.tabs.query({ windowId: tab.windowId });
  if (others.length || current?.id !== tab.id || current.url !== url || current.pendingUrl || isLeased(tab.id)) return;

  // Remove only the marker so a tab added during the sweep survives.
  await chrome.tabs.remove(tab.id);
  await chrome.storage.local.remove(KEY);
}

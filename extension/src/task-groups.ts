// A Chrome group needs a tab at creation. A private, extension-owned anchor
// keeps the group available between commands and proves ownership after restart.
const KEY = 'opencli_task_group_markers_v1';

export type TaskGroup = { windowId: number; groupId: number; anchorId: number };

async function markers(): Promise<Record<string, string>> {
  const data = await chrome.storage.local.get(KEY);
  return data[KEY] ?? {};
}

export function markerUrl(token: string): string {
  return `${chrome.runtime.getURL('idle.html')}#task-${token}`;
}

export async function saveTaskMarker(name: string, token: string): Promise<void> {
  await chrome.storage.local.set({ [KEY]: { ...await markers(), [name]: token } });
}

export async function forgetTaskMarker(name: string): Promise<void> {
  const all = await markers();
  delete all[name];
  await chrome.storage.local.set({ [KEY]: all });
}

async function findMarker(token: string): Promise<chrome.tabs.Tab | undefined> {
  if (!/^[a-f0-9-]{36}$/.test(token)) return;
  const matches = (await chrome.tabs.query({})).filter(tab => tab.url === markerUrl(token));
  if (matches.length !== 1 || matches[0].pendingUrl || matches[0].incognito) return;
  return matches[0];
}

export async function findTaskGroup(name: string): Promise<TaskGroup | undefined> {
  const token = (await markers())[name];
  if (typeof token !== 'string') return;
  const tab = await findMarker(token);
  if (tab?.id === undefined || tab.groupId === undefined || tab.groupId === chrome.tabGroups.TAB_GROUP_ID_NONE) return;
  return { windowId: tab.windowId, groupId: tab.groupId, anchorId: tab.id };
}

export async function sweepTaskMarkers(liveGroups: Set<string>, reservedTabs: Set<number>): Promise<void> {
  for (const [name, token] of Object.entries(await markers())) {
    if (liveGroups.has(name)) continue;
    const tab = await findMarker(token);
    if (tab?.id === undefined || reservedTabs.has(tab.id)) continue;
    const window = await chrome.windows.get(tab.windowId);
    if (window.type !== 'normal' || window.incognito) continue;
    const tabs = await chrome.tabs.query({ windowId: tab.windowId });
    if (tabs.length === 1 && tabs[0].id === tab.id && tabs[0].url === markerUrl(token) && !tabs[0].pendingUrl) {
      await chrome.tabs.remove(tab.id);
      await forgetTaskMarker(name);
    }
  }
}

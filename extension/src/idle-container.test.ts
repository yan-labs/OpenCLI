import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { removeIdleInteractivePlaceholder } from './idle-container';
const KEY = 'opencli_idle_interactive_v1';
const token = '00000000-0000-4000-8000-000000000001';
const marker = `chrome-extension://opencli/idle.html#${token}`;
let storage: Record<string, unknown>;
let tabs: any[];
let window: any;
let chromeMock: any;
beforeEach(() => {
  storage = { [KEY]: token };
  tabs = [{ id: 70, windowId: 7, groupId: 400, url: marker }];
  window = { id: 7, type: 'normal', incognito: false };
  chromeMock = {
    runtime: { getURL: (path: string) => `chrome-extension://opencli/${path}` },
    storage: { local: {
      get: vi.fn(async (key: string) => ({ [key]: storage[key] })),
      remove: vi.fn(async (key: string) => { delete storage[key]; }),
    } },
    tabs: {
      query: vi.fn(async ({ windowId }: any) => tabs.filter(t => windowId === undefined || t.windowId === windowId)),
      remove: vi.fn(async () => {}),
    },
    windows: { get: vi.fn(async () => window) },
  };
  vi.stubGlobal('chrome', chromeMock);
});
afterEach(() => vi.unstubAllGlobals());
describe('idle container ownership', () => {
  it('recovers a sole marked idle tab without relying on appearance', async () => {
    await removeIdleInteractivePlaceholder(() => false);
    expect(chromeMock.tabs.remove).toHaveBeenCalledExactlyOnceWith(70);
    expect(storage[KEY]).toBeUndefined();
  });
  it.each(['https://user.example/form', 'about:blank', 'chrome://newtab/', 'chrome-extension://opencli/idle.html', 'chrome-extension://other/idle.html#'+token, marker+'old'])('does not claim unmarked or stale tabs: %s', async url => {
    tabs[0].url = url;
    await removeIdleInteractivePlaceholder(() => false);
    expect(chromeMock.tabs.remove).not.toHaveBeenCalled();
  });
  it('does not infer ownership when local evidence was cleared', async () => {
    storage = {};
    await removeIdleInteractivePlaceholder(() => false);
    expect(chromeMock.tabs.remove).not.toHaveBeenCalled();
  });
  it('rejects duplicate markers instead of picking the lowest window id', async () => {
    tabs.push({ ...tabs[0], id: 80, windowId: 8 });
    await removeIdleInteractivePlaceholder(() => false);
    expect(chromeMock.tabs.remove).not.toHaveBeenCalled();
  });
  it('leaves personal tabs in a mixed window untouched', async () => {
    tabs.push({ id: 71, windowId: 7, groupId: 400, url: 'https://user.example' });
    await removeIdleInteractivePlaceholder(() => false);
    expect(chromeMock.tabs.remove).not.toHaveBeenCalled();
  });
  it('does not remove a tab reserved by any lease, including bound leases', async () => {
    await removeIdleInteractivePlaceholder(tabId => tabId === 70);
    expect(chromeMock.tabs.remove).not.toHaveBeenCalled();
  });
  it.each([{ incognito: true }, { type: 'popup' }])('rejects unsupported windows: %j', async patch => {
    Object.assign(window, patch);
    await removeIdleInteractivePlaceholder(() => false);
    expect(chromeMock.tabs.remove).not.toHaveBeenCalled();
  });
  it('does not remove a marker navigating to user content', async () => {
    tabs[0].pendingUrl = 'https://user.example';
    await removeIdleInteractivePlaceholder(() => false);
    expect(chromeMock.tabs.remove).not.toHaveBeenCalled();
    expect(storage[KEY]).toBe(token);
  });
  it('rechecks window membership before removing', async () => {
    chromeMock.tabs.query.mockResolvedValueOnce([...tabs]).mockResolvedValueOnce([...tabs, { id: 71, windowId: 7 }]);
    await removeIdleInteractivePlaceholder(() => false);
    expect(chromeMock.tabs.remove).not.toHaveBeenCalled();
  });
  it('propagates storage failures instead of inventing ownership', async () => {
    chromeMock.storage.local.get.mockRejectedValue(new Error('storage unavailable'));
    await expect(removeIdleInteractivePlaceholder(() => false)).rejects.toThrow('storage unavailable');
  });
});

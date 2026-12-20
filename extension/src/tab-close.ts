const DIALOG_TIMEOUT_MS = 500;
const CLOSE_TIMEOUT_MS = 2_000;

function within<T>(operation: Promise<T>, timeout: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  return Promise.race([
    operation,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('Chrome tab cleanup timed out.')), timeout);
    }),
  ]).finally(() => clearTimeout(timer));
}

export async function removeBrowserTab(tabId: number, verify = false): Promise<void> {
  const target = { tabId };
  const debuggerApi = chrome.debugger;
  const handleDialog = (sender: chrome.debugger.Debuggee, method: string, params?: object) => {
    if (sender.tabId !== tabId || method !== 'Page.javascriptDialogOpening') return;
    const accept = (params as { type?: string } | undefined)?.type === 'beforeunload';
    void Promise.resolve(debuggerApi.sendCommand(target, 'Page.handleJavaScriptDialog', { accept })).catch(() => {});
  };
  debuggerApi.onEvent.addListener(handleDialog);
  try {
    // The tab can already be attached by an earlier OpenCLI command.
    await within(Promise.resolve(debuggerApi.attach(target, '1.3')), DIALOG_TIMEOUT_MS).catch(() => {});
    await within(Promise.resolve(debuggerApi.sendCommand(target, 'Page.enable')), DIALOG_TIMEOUT_MS).catch(() => {});
    // Covers an alert opened before the close listener was installed.
    await within(Promise.resolve(debuggerApi.sendCommand(target, 'Page.handleJavaScriptDialog', { accept: true })),
      DIALOG_TIMEOUT_MS).catch(() => {});
    try {
      // Chromium's tabs.remove calls WebContents::Close directly.
      await within(chrome.tabs.remove(tabId), CLOSE_TIMEOUT_MS);
      if (!verify || !await tabExists(tabId)) return;
    } catch (err) {
      if (!verify && (!(err instanceof Error) || !err.message.includes('cleanup timed out'))) throw err;
      if (verify && !await tabExists(tabId)) return;
    }
    await within(Promise.resolve(debuggerApi.sendCommand(target, 'Page.handleJavaScriptDialog', { accept: true })),
      DIALOG_TIMEOUT_MS).catch(() => {});
    if (verify) {
      // Close the target directly if Chrome accepted removal but left it alive.
      await within(Promise.resolve(debuggerApi.sendCommand(target, 'Target.closeTarget', {})), DIALOG_TIMEOUT_MS).catch(() => {});
      if (!await tabExists(tabId)) return;
    }
    await within(chrome.tabs.remove(tabId), CLOSE_TIMEOUT_MS);
    if (verify && await tabExists(tabId)) throw new Error('The Chrome tab is still open.');
  } finally {
    debuggerApi.onEvent.removeListener?.(handleDialog);
    void Promise.resolve(debuggerApi.detach(target)).catch(() => {});
  }
}


async function tabExists(tabId: number): Promise<boolean> {
  const tabs = await within(chrome.tabs.query({}), DIALOG_TIMEOUT_MS);
  return tabs.some(tab => tab.id === tabId);
}

export async function windowExists(windowId: number): Promise<boolean> {
  const windows = await within(chrome.windows.getAll(), DIALOG_TIMEOUT_MS);
  return windows.some(window => window.id === windowId);
}

export async function removeBrowserWindow(windowId: number, tabs: chrome.tabs.Tab[]): Promise<void> {
  await Promise.allSettled(tabs.flatMap(tab => tab.id === undefined ? [] : [removeBrowserTab(tab.id, true)]));
  if (!await windowExists(windowId)) return;
  await within(chrome.windows.remove(windowId), CLOSE_TIMEOUT_MS).catch(() => {});
  if (await windowExists(windowId)) throw new Error('The Chrome window is still open.');
}

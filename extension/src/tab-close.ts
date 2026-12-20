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

export async function removeBrowserTab(tabId: number): Promise<void> {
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
    } catch (err) {
      if (!(err instanceof Error) || !err.message.includes('cleanup timed out')) throw err;
      // Retry the native close after dismissing any late dialog.
      await within(Promise.resolve(debuggerApi.sendCommand(target, 'Page.handleJavaScriptDialog', { accept: true })),
        DIALOG_TIMEOUT_MS).catch(() => {});
      await within(chrome.tabs.remove(tabId), CLOSE_TIMEOUT_MS);
    }
  } finally {
    debuggerApi.onEvent.removeListener?.(handleDialog);
    void Promise.resolve(debuggerApi.detach(target)).catch(() => {});
  }
}

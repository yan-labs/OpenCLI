import { afterEach, expect, it, vi } from 'vitest';
import { removeBrowserTab } from './tab-close';

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

it.each(['alert', 'beforeunload'] as const)('answers a %s dialog and removes the tab', async type => {
  let listener: (source: { tabId: number }, method: string, params: { type: string }) => void;
  const sendCommand = vi.fn(async () => {});
  const remove = vi.fn(async () => {
    listener({ tabId: 42 }, 'Page.javascriptDialogOpening', { type });
  });
  const removeListener = vi.fn();
  vi.stubGlobal('chrome', {
    debugger: { attach: vi.fn(), detach: vi.fn(), sendCommand,
      onEvent: { addListener: (fn: typeof listener) => { listener = fn; }, removeListener } },
    tabs: { remove },
  });
  await removeBrowserTab(42);
  expect(sendCommand).toHaveBeenLastCalledWith({ tabId: 42 }, 'Page.handleJavaScriptDialog', { accept: type === 'beforeunload' });
  expect(remove).toHaveBeenCalledExactlyOnceWith(42);
  expect(removeListener).toHaveBeenCalledWith(listener!);
});

it('clears an alert that was already open before starting the close', async () => {
  let alertOpen = true;
  const sendCommand = vi.fn(async (_target, method: string) => {
    if (method === 'Page.handleJavaScriptDialog') alertOpen = false;
  });
  const remove = vi.fn(async () => {
    if (alertOpen) throw new Error('The tab still has an open alert.');
  });
  vi.stubGlobal('chrome', {
    debugger: { attach: vi.fn(), detach: vi.fn(), sendCommand,
      onEvent: { addListener: vi.fn(), removeListener: vi.fn() } },
    tabs: { remove },
  });

  await removeBrowserTab(42);
  expect(sendCommand).toHaveBeenCalledWith({ tabId: 42 }, 'Page.handleJavaScriptDialog', { accept: true });
  expect(remove).toHaveBeenCalledExactlyOnceWith(42);
});

it('retries native close after a stalled removal and bounds the retry', async () => {
  vi.useFakeTimers();
  const remove = vi.fn(() => new Promise<void>(() => {}));
  vi.stubGlobal('chrome', {
    debugger: { attach: vi.fn(), detach: vi.fn(), sendCommand: vi.fn(),
      onEvent: { addListener: vi.fn(), removeListener: vi.fn() } },
    tabs: { remove },
  });
  const result = expect(removeBrowserTab(42)).rejects.toThrow('cleanup timed out');
  await vi.advanceTimersByTimeAsync(5_000);
  await result;
  expect(remove).toHaveBeenCalledTimes(2);
});

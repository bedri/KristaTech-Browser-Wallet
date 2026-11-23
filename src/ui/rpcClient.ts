export async function sendExtMessage<T = unknown>(
  type: string,
  payload: Record<string, unknown> = {}
): Promise<T> {
  const res = (await chrome.runtime.sendMessage({ type, payload })) as {
    ok?: boolean;
    result?: T;
    error?: string;
  };
  if (!res?.ok) {
    throw new Error(res?.error || `Extension action ${type} failed`);
  }
  return res.result as T;
}

export function applyThemeMeta(theme: 'system' | 'light' | 'dark'): void {
  const content = theme === 'system' ? 'light dark' : theme;
  const meta = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]');
  if (meta) meta.content = content;
  try {
    if (theme === 'system') localStorage.removeItem('color-scheme');
    else localStorage.setItem('color-scheme', theme);
  } catch {}
}

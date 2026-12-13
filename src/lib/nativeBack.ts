// Fallback destinations for native Android Back when the WebView has no
// previous history entry (for example, when a deep link opens directly).
export function getNativeBackTarget(pathname: string): string | null {
  if (pathname === '/') return null;

  const confirm = pathname.match(/^\/party\/(\d+)\/confirm\/?$/);
  if (confirm) return `/party/${confirm[1]}`;

  if (/^\/party\/\d+\/?$/.test(pathname)) return '/';
  if (pathname === '/owner') return '/';
  if (pathname.startsWith('/owner/')) return '/owner';
  if (/^\/invoice\/\d+\/?$/.test(pathname)) return '/';

  return '/';
}

import { Capacitor } from '@capacitor/core';

// Native Android builds use Capacitor's FileProvider-backed sharing plugin,
// which reliably exposes the generated file to Android apps such as WhatsApp.
// Browser/PWA builds continue to use the Web Share API and download fallback.
export type ShareResult = 'shared' | 'downloaded' | 'cancelled';

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result ?? '');
      const comma = result.indexOf(',');
      if (comma < 0) reject(new Error('INVALID_DATA_URL'));
      else resolve(result.slice(comma + 1));
    };
    reader.onerror = () => reject(reader.error ?? new Error('FILE_READ_FAILED'));
    reader.readAsDataURL(blob);
  });
}

function safeFilename(filename: string): string {
  return filename.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 120) || 'invoice.bin';
}

async function shareNativeFile(blob: Blob, filename: string, text: string): Promise<ShareResult> {
  const [{ Directory, Filesystem }, { Share }] = await Promise.all([
    import('@capacitor/filesystem'),
    import('@capacitor/share')
  ]);
  const saved = await Filesystem.writeFile({
    path: `shree-laundry/${safeFilename(filename)}`,
    data: await blobToBase64(blob),
    directory: Directory.Cache,
    recursive: true
  });
  await Share.share({
    title: 'Shree Laundry invoice',
    text,
    files: [saved.uri],
    dialogTitle: 'Share invoice'
  });
  return 'shared';
}

export async function shareFile(
  blob: Blob,
  filename: string,
  text: string
): Promise<ShareResult> {
  if (Capacitor.isNativePlatform()) {
    try {
      return await shareNativeFile(blob, filename, text);
    } catch (err) {
      if ((err as DOMException)?.name === 'AbortError') return 'cancelled';
      // If native sharing is unavailable, continue to the regular download fallback.
    }
  } else {
    const file = new File([blob], filename, { type: blob.type || 'application/octet-stream' });
    const canShareFiles =
      typeof navigator.share === 'function' &&
      typeof navigator.canShare === 'function' &&
      navigator.canShare({ files: [file] });

    if (canShareFiles) {
      try {
        await navigator.share({ files: [file], text });
        return 'shared';
      } catch (err) {
        // A cancelled share is not a successful share or a download.
        if ((err as DOMException)?.name === 'AbortError') return 'cancelled';
        // Fall through to download as a safe fallback.
      }
    }
  }

  // Fallback: download the file so it can be shared manually.
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = safeFilename(filename);
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return 'downloaded';
}

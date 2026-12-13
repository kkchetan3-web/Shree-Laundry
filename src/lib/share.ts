// WhatsApp / native sharing. On Android Chrome, navigator.share with files
// opens the system share sheet where the proprietor picks WhatsApp. We never
// claim the message was "sent" — that stays under the proprietor's control.

export type ShareResult = 'shared' | 'downloaded' | 'cancelled';

export async function shareFile(
  blob: Blob,
  filename: string,
  text: string
): Promise<ShareResult> {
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

  // Fallback: download the file so it can be shared manually.
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return 'downloaded';
}

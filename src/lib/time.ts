// Date/time helpers. The business operates in Asia/Kolkata (IST, UTC+5:30).
// Timestamps are stored as UTC epoch milliseconds so they stay correct even if
// the device's timezone is later changed.

export const IST_TZ = 'Asia/Kolkata';

export interface ISTParts {
  date: string; // e.g. "13/12/2026"
  time: string; // e.g. "04:35 PM"
  dateLong: string; // e.g. "13 Dec 2026"
}

export function formatIST(epoch: number): ISTParts {
  const d = new Date(epoch);
  const date = d.toLocaleDateString('en-IN', {
    timeZone: IST_TZ,
    day: '2-digit',
    month: '2-digit',
    year: 'numeric'
  });
  const time = d.toLocaleTimeString('en-IN', {
    timeZone: IST_TZ,
    hour: '2-digit',
    minute: '2-digit',
    hour12: true
  });
  const dateLong = d.toLocaleDateString('en-IN', {
    timeZone: IST_TZ,
    day: '2-digit',
    month: 'short',
    year: 'numeric'
  });
  return { date, time, dateLong };
}

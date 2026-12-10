import type { SoundMapEntry } from '../../storage/soundMapRepository';

export function extractTagTrailingNumber(label: string): number | null {
  const match = label.trim().match(/(\d+)$/);
  return match ? Number.parseInt(match[1], 10) : null;
}

export function splitTagDisplay(label: string): { primary: string; datePrefix: string | null } {
  const trimmed = label.trim();
  const match = trimmed.match(/^(\d{6})-([A-Za-z]\d+)$/);
  return match ? { primary: match[2].toUpperCase(), datePrefix: match[1] } : { primary: trimmed, datePrefix: null };
}

function categoryRank(entry: SoundMapEntry): number {
  const category = entry.categoryCode ?? entry.label.trim().match(/([A-Da-d])\d+$/)?.[1];
  const rank = ['A', 'B', 'C', 'D'].indexOf(category?.toUpperCase() ?? '');
  return rank === -1 ? 4 : rank;
}

export function matchTagsByTrailingNumber(entries: SoundMapEntry[], digits: string): SoundMapEntry[] {
  const cleaned = digits.replace(/[^0-9]/g, '');
  if (!cleaned) return [];
  const target = Number.parseInt(cleaned, 10);
  if (Number.isNaN(target) || target <= 0) return [];

  return entries.filter(entry => extractTagTrailingNumber(entry.label) === target)
    .sort((a, b) => categoryRank(a) - categoryRank(b)
      || Date.parse(b.createdAt) - Date.parse(a.createdAt)
      || a.label.localeCompare(b.label, 'en'));
}

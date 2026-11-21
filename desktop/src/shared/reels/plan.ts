/** Auto-sorting reels is a paid feature (spec, Plans). `plan` is the last one main saw from /usage; null = never seen. */
export function canAutoSort(plan: string | null): boolean {
  return plan === 'standard' || plan === 'pro';
}

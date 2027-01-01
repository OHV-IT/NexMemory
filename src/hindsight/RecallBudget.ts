export type RecallBudget = 'low' | 'mid' | 'high';

export function normalizeRecallBudget(value: unknown): RecallBudget {
  return value === 'low' || value === 'high' ? value : 'mid';
}

export function normalizeMaxTokens(value: unknown, fallback = 4096): number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : fallback;
}

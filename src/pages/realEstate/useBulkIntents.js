import { useCallback } from 'react';
import { listRealEstateBulkIntents } from '@/lib/api';
import useHiringData from '../hiring/useHiringData';

/**
 * The fixed list of bulk-call intents (backend app/agents/real_estate/intents.py), loaded once: `intentLabel(code)`
 * is its label, or the code itself until the list has loaded (or for a code the list does not have).
 */
export default function useBulkIntents() {
  const { data } = useHiringData(() => listRealEstateBulkIntents(), []);
  const intentLabel = useCallback(
    (code) => (data || []).find((item) => item.code === code)?.label || code,
    [data],
  );
  return { intents: data, intentLabel };
}

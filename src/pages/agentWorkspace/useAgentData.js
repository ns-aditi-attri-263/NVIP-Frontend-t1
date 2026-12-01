// Data both agent Overviews load: the agent's numbers for a period (dashboard summary, filtered to the agent type)
// and the upcoming meetings it booked.

import { useCallback, useEffect, useState } from 'react';
import { useAuth } from '@/lib/AuthContext';
import { getVoiceDashboardSummary } from '@/lib/api';
import { canViewAssistants } from '@/lib/rbac';
import { RANGES, userTimeZone, windowFor } from '@/lib/voiceDashboard';
import { loadUpcomingMeetings } from './upcomingMeetings';

/** The agent's numbers for the chosen period: { allowed, summary, error, rangeId, setRangeId, range }. */
export function useAgentSummary(agentType, tz) {
  const { user } = useAuth();
  const allowed = canViewAssistants(user); // the summary answers 403 to other roles
  const [rangeId, setRangeId] = useState('today');
  const [summary, setSummary] = useState(null);
  const [error, setError] = useState(null);
  const load = useCallback(async () => {
    if (!allowed) return;
    try {
      const res = await getVoiceDashboardSummary({ ...windowFor(rangeId), tz: tz || userTimeZone(), agent_type: agentType });
      setSummary(res.data);
      setError(null);
    } catch {
      setError("This agent's numbers couldn't be loaded.");
    }
  }, [agentType, rangeId, allowed, tz]);
  useEffect(() => { load(); }, [load]);
  return { allowed, summary, error, rangeId, setRangeId, range: RANGES.find((r) => r.id === rangeId) || RANGES[0] };
}

/** This agent's upcoming bookings; null while loading. */
export function useAgentMeetings(agentType) {
  const [meetings, setMeetings] = useState(null);
  useEffect(() => {
    let cancelled = false;
    loadUpcomingMeetings(agentType)
      .then((found) => { if (!cancelled) setMeetings(found); })
      .catch(() => { if (!cancelled) setMeetings({ total: null, events: [], error: true }); });
    return () => { cancelled = true; };
  }, [agentType]);
  return meetings;
}

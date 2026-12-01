// Upcoming meetings booked by one agent (GET /api/v1/appointments?agent_type=&tab=upcoming): the meetings whose
// booking call ran as that agent type (appointments.source_vapi_call_id). Calendar events carry no agent, so a meeting
// added straight to the calendar is in neither workspace.

import { getAppointments } from '@/lib/api';

/** { total, events: [{ id, title, start: Date, attendees, executive }] }, soonest first; throws when the API fails. */
export async function loadUpcomingMeetings(agentType, limit = 5) {
  const res = await getAppointments({ tab: 'upcoming', agent_type: agentType, page_size: limit });
  const data = res?.data || {};
  return {
    total: data.counts?.upcoming ?? (data.items || []).length,
    events: (data.items || []).map((a) => ({
      id: a.id,
      title: [a.attendee?.name || a.prospect?.name || 'Lead', a.meeting_type].filter(Boolean).join(' · '),
      start: new Date(a.start),
      attendees: a.attendee?.email ? [a.attendee.email] : [],
      executive: a.executive?.name || null,
    })).filter((e) => !Number.isNaN(e.start.getTime())),
  };
}

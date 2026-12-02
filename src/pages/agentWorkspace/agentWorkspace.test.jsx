import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, useLocation } from 'react-router-dom';
import * as api from '@/lib/api';
import { USERS, renderWithAuth } from '@/test/renderWithAuth';
import { AppShell } from '@/App';
import { WorkspaceRedirect } from './workspaceAgents';
import { slugForType, tabsFor, typeForSlug, workspacePath } from '@/lib/agentWorkspace';

jest.mock('@/lib/api');

const NEW = { features: { agent_instances: true, shared_assistants: true, appointment_booking: true, product_catalog: true } };
const admin = { ...USERS.tenant_admin, ...NEW };
const manager = { ...USERS.manager, ...NEW };

function Where() {
  const location = useLocation();
  return <p data-testid="location">{`${location.pathname}${location.search}`}</p>;
}
const where = () => screen.getByTestId('location').textContent;

const SUMMARY = {
  kpis: {
    dialed: { value: 12, previous: 10 }, connected: { value: 5, previous: 4 }, connect_rate: { value: 0.4167, previous: 0.4 },
    hot_leads: { value: 2, previous: 1 }, inbound: { value: 3, previous: 1 }, conversations_30s: { value: 4, previous: 3 },
    meetings_booked: { value: 4, previous: 2 }, transfers: { value: 1, previous: 0 }, callbacks_owed: { value: 2 },
    inbound_hot_without_meeting: { value: 1, previous: 0 },
  },
  inbound_by_hour: Array.from({ length: 24 }, (_, hour) => ({ hour, calls: hour === 10 ? 2 : hour === 21 ? 1 : 0 })),
  inbound_reasons: [{ intent: 'demo_request', n: 2 }],
  inbound_unassessed: 1,
  funnel: [{ step: 'dialed', n: 12, share_of_dialed: 1 }, { step: 'connected', n: 5, share_of_dialed: 0.4167 },
    { step: 'interested', n: 3, share_of_dialed: 0.25 }, { step: 'hot', n: 2, share_of_dialed: 0.1667 }],
  recent_calls: [{ id: 41, started_at: '2026-12-01T05:00:00Z', lead_label: 'Asha Rao', phone_masked: '+91 98•••• 10',
    outcome: 'interested', duration_seconds: 95, direction: 'outbound', intent: 'demo_request' }],
};

function usable(...types) {
  api.listAvailableAgentTypes.mockResolvedValue({ data: types.map((type, i) => ({ id: i + 1, agent_type: type, usable: true })) });
}

beforeEach(() => {
  jest.clearAllMocks();
  // Pages a redirect lands on (the Agents page, the configuration editor) load their own data: answer empty.
  Object.values(api).forEach((fn) => { if (jest.isMockFunction(fn)) fn.mockResolvedValue({ data: [] }); });
  api.getAgentInstance.mockRejectedValue({ response: { status: 403 } });
  usable('sdr_outbound', 'sdr_inbound');
  api.listAgentInstances.mockResolvedValue({ data: [{ id: 'i-1', agent_type: 'sdr_outbound', published_version: 3 }] });
  api.getAgentInstanceVersion.mockResolvedValue({ data: { payload: { persona: { name: 'Riya' }, languages: { primary: 'en' } } } });
  api.getVoiceDashboardSummary.mockResolvedValue({ data: SUMMARY });
  api.getVoiceCampaigns.mockResolvedValue({ data: { campaigns: [
    { id: 'c-1', name: 'Diwali offer', status: 'processing', status_label: 'Running', total_leads: 10, processed_leads: 4 },
    { id: 'c-2', name: 'Old leads', status: 'paused', paused_by_kind: 'system', pause_reason_code: 'no_caller_id',
      status_label: 'Paused', total_leads: 5, processed_leads: 0 },
  ] } });
  // Meetings booked on each agent's calls (GET /api/v1/appointments?agent_type=): different per agent.
  api.getAppointments.mockImplementation((params) => Promise.resolve({ data: params.agent_type === 'sdr_inbound'
    ? { items: [{ id: 'm-9', start: '2099-01-05T11:00:00Z', attendee: { name: 'Caller Kiran' }, meeting_type: 'Demo' }],
      counts: { upcoming: 1 } }
    : { items: [{ id: 'm-1', start: '2099-01-02T09:00:00Z', attendee: { name: 'Asha', email: 'asha@x.co' }, meeting_type: 'Intro call' },
      { id: 'm-2', start: '2099-01-03T10:00:00Z', attendee: { name: 'Ravi' }, executive: { name: 'Mona' } }],
    counts: { upcoming: 2 } } }));
  api.getCalendarConnections.mockResolvedValue({ data: [{ id: 'cal-1', status: 'connected', is_primary: true }] });
  api.getIntentReviewQueue.mockResolvedValue({ data: { total: 1 } });
  api.getCallLogDetail.mockResolvedValue({ data: { id: 41, phone_number: '+919800000010', customer_name: 'Asha Rao',
    summary: 'Wants a demo next week.', recording_url: null } });
  api.getCallIntentAssessment.mockResolvedValue({ data: { assessment: { prospect_id: 'p-1', recommended_action: 'book_meeting' } } });
  api.getLeadScore.mockResolvedValue({ data: { lead_score: 82.4 } });
});

describe('slugs', () => {
  test('one place maps readable slugs to agent types', () => {
    expect(typeForSlug('outbound-sdr')).toBe('sdr_outbound');
    expect(typeForSlug('inbound-sdr')).toBe('sdr_inbound');
    expect(slugForType('sdr')).toBe('outbound-sdr');
    expect(workspacePath('sdr_inbound', 'call-logs')).toBe('/agents/inbound-sdr/call-logs');
    expect(workspacePath('sdr_outbound', 'campaigns', 'c-9')).toBe('/agents/outbound-sdr/campaigns/c-9');
  });

  test('each agent type has its own tabs; no Knowledge base for either', () => {
    const ids = (type) => tabsFor(type, admin).map((t) => t.id);
    expect(ids('sdr_outbound')).toEqual(['overview', 'campaigns', 'prospects', 'single-call', 'call-logs', 'meetings',
      'inbox', 'operations', 'catalog', 'configuration']);
    expect(ids('sdr_inbound')).toEqual(['overview', 'prospects', 'call-logs', 'meetings', 'inbox', 'operations',
      'catalog', 'configuration']);
    [...tabsFor('sdr_outbound', admin), ...tabsFor('sdr_inbound', admin)]
      .forEach((tab) => expect(tab.label.toLowerCase()).not.toMatch(/knowledge|shared/));
  });
});

describe('routes in the app shell', () => {
  const at = (path, user = admin) => renderWithAuth(<><AppShell /><Where /></>, { user, path });

  test.each([
    ['/agents/sdr_outbound', '/agents/outbound-sdr/configuration'],
    ['/agents/sdr_inbound', '/agents/inbound-sdr/configuration'],
    ['/agents/sdr', '/agents/outbound-sdr/configuration'],
  ])('the old configuration URL %s goes to %s', async (from, to) => {
    at(from);
    await waitFor(() => expect(where()).toBe(to));
  });

  test('a new slug is a workspace, never the old /agents/:agentType configuration page', async () => {
    at('/agents/outbound-sdr');
    await waitFor(() => expect(where()).toBe('/agents/outbound-sdr/overview'));
    expect(await screen.findByTestId('agent-workspace')).toHaveAttribute('data-agent', 'outbound-sdr');
    expect(screen.queryByTestId('agent-config')).not.toBeInTheDocument();
    expect(screen.queryByText('This agent has no configuration here')).not.toBeInTheDocument();
  });

  test('Inbound SDR has no Campaigns: that tab goes to its Overview', async () => {
    at('/agents/inbound-sdr/campaigns');
    await waitFor(() => expect(where()).toBe('/agents/inbound-sdr/overview'));
    const nav = await screen.findByRole('navigation', { name: 'Inbound SDR sections' });
    expect(within(nav).queryByRole('link', { name: /Campaigns/ })).not.toBeInTheDocument();
    expect(within(nav).queryByRole('link', { name: /Single call/ })).not.toBeInTheDocument();
    expect(within(nav).getByRole('link', { name: /Call logs/ })).toHaveAttribute('href', '/agents/inbound-sdr/call-logs');
  });

  test('an unknown agent goes back to the Agents page', async () => {
    at('/agents/nope/overview');
    await waitFor(() => expect(where()).toBe('/agents'));
  });

  test('LEGACY MODE: /agents/sdr_outbound is still the old configuration page, untouched', async () => {
    at('/agents/sdr_outbound', { ...USERS.tenant_admin, features: {} });
    expect(await screen.findByText("Agent configuration isn't enabled for your account")).toBeInTheDocument();
    expect(where()).toBe('/agents/sdr_outbound');
    expect(screen.queryByTestId('agent-workspace')).not.toBeInTheDocument();
  });

  test('the platform Dashboard stays where it is in NEW MODE', async () => {
    api.getRoleDashboard.mockResolvedValue({ data: { widgets: {} } });
    at('/dashboard');
    expect(await screen.findByTestId('role-dashboard')).toBeInTheDocument();
    expect(where()).toBe('/dashboard');
  });

  test('old shared pages go to the matching tab (Outbound SDR first), query kept', async () => {
    at('/inbox?kind=brochure');
    await waitFor(() => expect(where()).toBe('/agents/outbound-sdr/inbox?kind=brochure'));
  });
});

describe('WorkspaceRedirect (old platform URLs)', () => {
  const routes = [
    <Route key="calls" path="/call-logs" element={<WorkspaceRedirect tab="call-logs"><p>legacy calls</p></WorkspaceRedirect>} />,
    <Route key="campaign" path="/voice-campaigns/:campaignId" element={
      <WorkspaceRedirect tab="campaigns" outboundOnly rest={(p) => p.campaignId}><p>legacy campaign</p></WorkspaceRedirect>} />,
    <Route key="ops" path="/operations/:tab" element={
      <WorkspaceRedirect tab="operations" rest={(p) => p.tab}><p>legacy operations</p></WorkspaceRedirect>} />,
  ];
  const at = (path, user = manager) => renderWithAuth(<Where />, { user, path, routes });

  test('a campaign deep link keeps its id in Outbound SDR', async () => {
    at('/voice-campaigns/c-77');
    await waitFor(() => expect(where()).toBe('/agents/outbound-sdr/campaigns/c-77'));
  });

  test('a call deep link keeps ?call= and opens in the only agent the tenant has', async () => {
    usable('sdr_inbound');
    at('/call-logs?call=41');
    await waitFor(() => expect(where()).toBe('/agents/inbound-sdr/call-logs?call=41'));
  });

  test('an operations screen keeps its sub-tab', async () => {
    at('/operations/intent-review');
    await waitFor(() => expect(where()).toBe('/agents/outbound-sdr/operations/intent-review'));
  });

  test('with no SDR agent: the Agents page', async () => {
    usable();
    at('/call-logs');
    await waitFor(() => expect(where()).toBe('/agents'));
  });

  test('LEGACY MODE renders the old page', () => {
    at('/call-logs', { ...USERS.manager, features: {} });
    expect(screen.getByText('legacy calls')).toBeInTheDocument();
    expect(api.listAvailableAgentTypes).not.toHaveBeenCalled();
  });
});

describe('Overview', () => {
  const open = (path = '/agents/outbound-sdr/overview', user = admin) => renderWithAuth(<><AppShell /><Where /></>, { user, path });

  test('asks for this agent type only and shows its numbers, funnel, attention list and campaigns', async () => {
    open();
    expect(await screen.findByTestId('overview-kpis')).toHaveTextContent('Calls made');
    expect(api.getVoiceDashboardSummary).toHaveBeenCalledWith(expect.objectContaining({ agent_type: 'sdr_outbound' }));
    // Meetings this agent booked (Gap B), and Meetings booked for the period as a KPI.
    expect(api.getAppointments).toHaveBeenCalledWith(expect.objectContaining({ tab: 'upcoming', agent_type: 'sdr_outbound' }));
    const meetings = await screen.findByTestId('overview-meetings');
    await waitFor(() => expect(meetings).toHaveTextContent('Asha · Intro call'));
    expect(meetings).toHaveTextContent('Ravi');
    expect(meetings).not.toHaveTextContent('Caller Kiran');
    expect(screen.getByTestId('overview-kpis')).toHaveTextContent('Meetings booked');
    expect(screen.getByTestId('overview-kpis')).not.toHaveTextContent('Upcoming meetings');
    expect(screen.getByTestId('overview-kpis')).toHaveTextContent('42%');
    expect(screen.getByTestId('overview-funnel')).toHaveTextContent('Hot lead');
    const attention = screen.getByTestId('overview-attention');
    await waitFor(() => expect(attention).toHaveTextContent('1 call waiting for intent review'));
    expect(attention).toHaveTextContent('2 hot leads in this period');
    expect(attention).toHaveTextContent('Old leads: No caller ID number is set for this account');
    expect(within(attention).getByRole('link', { name: /Review/ })).toHaveAttribute('href', '/agents/outbound-sdr/operations/intent-review');
    expect(screen.getByTestId('overview-campaigns')).toHaveTextContent('4 / 10 leads');
    // Sidebar counts: one live campaign, two upcoming meetings.
    expect(await screen.findByTestId('workspace-count-campaigns')).toHaveTextContent('1');
    expect(screen.getByTestId('workspace-count-meetings')).toHaveTextContent('2');
  });

  test('the period toggle asks again for the new window', async () => {
    open();
    await screen.findByTestId('overview-kpis');
    await userEvent.click(screen.getByRole('radio', { name: '7 days' }));
    await waitFor(() => expect(api.getVoiceDashboardSummary).toHaveBeenCalledTimes(2));
  });

  test('a recent call opens the side panel with its score, summary and next step', async () => {
    open();
    await userEvent.click(await screen.findByRole('button', { name: /Asha Rao/ }));
    const panel = await screen.findByTestId('call-side-panel');
    expect(await within(panel).findByTestId('call-lead-score')).toHaveTextContent('82');
    expect(panel).toHaveTextContent('Wants a demo next week.');
    expect(within(panel).getByTestId('call-next-step')).toHaveTextContent('Book meeting');
    expect(within(panel).getByRole('link', { name: 'Open transcript' })).toHaveAttribute('href', '/agents/outbound-sdr/call-logs?call=41');
    expect(within(panel).getByRole('link', { name: 'Call again' }).getAttribute('href'))
      .toBe('/agents/outbound-sdr/single-call?phone=%2B919800000010&name=Asha+Rao');
  });


  test('the search box opens this agent\'s call logs searched', async () => {
    open();
    await screen.findByTestId('agent-workspace');
    await userEvent.type(screen.getByRole('searchbox', { name: /Search Outbound SDR calls/ }), 'Asha{enter}');
    await waitFor(() => expect(where()).toBe('/agents/outbound-sdr/call-logs?search=Asha'));
  });
});

describe('Inbound SDR Overview', () => {
  const open = (path = '/agents/inbound-sdr/overview') => renderWithAuth(<><AppShell /><Where /></>, { user: admin, path });
  const ready = () => {
    api.listAgentInstances.mockResolvedValue({ data: [{ id: 'i-2', agent_type: 'sdr_inbound', published_version: 2 }] });
    api.getAgentInstanceVersion.mockResolvedValue({ data: { payload: {
      persona: { name: 'Priya' }, inbound: { business_hours: { days: ['mon'], start_time: '09:00', end_time: '18:00' } },
      handoff: { enabled: true, after_hours: 'callback', targets: [{ label: 'Sales desk', number: '+919800000001' }] },
    } } });
    api.previewAgentInstance.mockResolvedValue({ data: { variable_values: {
      business_status: 'open until 18:00', business_hours: 'Monday 9 AM to 6 PM', tenant_timezone: 'Asia/Kolkata' } } });
    api.listOwnPhoneNumbers.mockResolvedValue({ data: [{ id: 'n-1', inbound_mode: 'shared', phone_number: '+918000000000' }] });
    api.getCallLogs.mockResolvedValue({ data: { logs: [], total: 12 } });
  };

  test('the line, its numbers, why people called and what needs a person', async () => {
    ready();
    open();
    const status = await screen.findByTestId('inbound-line-status');
    expect(status).toHaveTextContent('Open now');
    expect(status).toHaveTextContent('Until 18:00');
    expect(status).toHaveTextContent('+918000000000');
    expect(status).toHaveTextContent('After hours: takes the details and books a callback for your team');
    expect(status).toHaveTextContent('Transfers to Sales desk');
    expect(within(status).getByRole('link', { name: /Call your agent to test/ })).toHaveAttribute('href', 'tel:+918000000000');
    expect(api.previewAgentInstance).toHaveBeenCalledWith('sdr_inbound', { version_n: 2 });

    const kpis = await screen.findByTestId('overview-kpis');
    ['Calls answered', 'Meetings booked', 'Sent to your team'].forEach((title) => expect(kpis).toHaveTextContent(title));
    expect(kpis).not.toHaveTextContent('Upcoming meetings');
    expect(api.getVoiceDashboardSummary).toHaveBeenCalledWith(expect.objectContaining({ agent_type: 'sdr_inbound', tz: 'Asia/Kolkata' }));
    // After-hours bars are dimmed (21:00 is outside 09:00-18:00).
    const byHour = screen.getByTestId('inbound-by-hour');
    expect(byHour.querySelectorAll('[data-after-hours="true"]').length).toBeGreaterThan(0);
    expect(screen.getByTestId('inbound-reasons')).toHaveTextContent('Demo request');
    expect(screen.getByTestId('inbound-reasons')).toHaveTextContent('1 more not assessed yet.');

    const attention = screen.getByTestId('overview-attention');
    expect(attention).toHaveTextContent('2 callbacks owed to callers');
    expect(attention).toHaveTextContent('1 hot caller with no meeting booked');
    expect(attention).not.toHaveTextContent('Open campaign');  // campaigns are Outbound SDR's only
    expect(within(attention).getByRole('link', { name: /Open callbacks/ })).toHaveAttribute('href', '/agents/inbound-sdr/operations/callbacks');

    const meetings = screen.getByTestId('overview-meetings');
    await waitFor(() => expect(meetings).toHaveTextContent('Caller Kiran · Demo'));
    expect(meetings).not.toHaveTextContent('Asha');
    expect(screen.getByTestId('overview-recent-calls')).toHaveTextContent('Demo request');
    expect(screen.queryByTestId('overview-funnel-section')).not.toBeInTheDocument();
    expect(screen.queryByTestId('overview-campaigns')).not.toBeInTheDocument();
    // The sidebar: Callers (not Prospects), and this agent's own upcoming meetings.
    const nav = screen.getByRole('navigation', { name: 'Inbound SDR sections' });
    expect(within(nav).getByRole('link', { name: /Callers/ })).toHaveAttribute('href', '/agents/inbound-sdr/prospects');
    expect(within(nav).queryByRole('link', { name: /Prospects/ })).not.toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId('workspace-count-meetings')).toHaveTextContent('1'));
  });

  test('no number connected: the checklist with the missing step highlighted, not zero cards', async () => {
    ready();
    api.listOwnPhoneNumbers.mockResolvedValue({ data: [] });
    api.getCalendarConnections.mockResolvedValue({ data: [] });
    open();
    const checklist = await screen.findByTestId('inbound-ready-checklist');
    expect(checklist).toHaveTextContent('Get Priya ready to answer calls');
    expect(screen.getByTestId('ready-published')).toHaveAttribute('data-state', 'done');
    expect(screen.getByTestId('ready-calendar')).toHaveAttribute('data-state', 'missing');
    expect(screen.getByTestId('ready-calendar').className).toContain('border-primary');  // the first missing step
    expect(screen.getByTestId('ready-number')).toHaveAttribute('data-state', 'missing');
    expect(within(screen.getByTestId('ready-calendar')).getByRole('link', { name: 'Connect calendar' })).toHaveAttribute('href', '/settings/calendar');
    expect(checklist).toHaveTextContent('What you’ll see here');
    expect(screen.queryByTestId('overview-kpis')).not.toBeInTheDocument();
  });

  test('a number but no call ever: still the checklist', async () => {
    ready();
    api.getCallLogs.mockResolvedValue({ data: { logs: [], total: 0 } });
    open();
    expect(await screen.findByTestId('inbound-ready-checklist')).toBeInTheDocument();
    expect(screen.getByTestId('ready-number')).toHaveAttribute('data-state', 'done');
  });

  test('switching from Outbound keeps none of its campaigns', async () => {
    ready();
    open('/agents/outbound-sdr/overview');
    await waitFor(() => expect(screen.getByTestId('overview-attention')).toHaveTextContent('Old leads'));
    await userEvent.click(screen.getByRole('link', { name: /Switch to Inbound SDR/ }));
    await waitFor(() => expect(where()).toBe('/agents/inbound-sdr/overview'));
    const attention = await screen.findByTestId('overview-attention');
    expect(attention).not.toHaveTextContent('Old leads');
  });
});

describe('Meetings tab', () => {
  test('the Meetings layout with only the meetings this agent booked (no calendar events, no booking)', async () => {
    // Inside the page's "next 30 days".
    const soon = new Date(Date.now() + 2 * 86400000).toISOString();
    api.getAppointments.mockImplementation((params) => Promise.resolve({ data: params.agent_type === 'sdr_inbound'
      ? { items: [{ id: 'm-9', start: soon, attendee: { name: 'Caller Kiran' }, meeting_type: 'Demo' }], counts: { upcoming: 1 } }
      : { items: [{ id: 'm-1', start: soon, attendee: { name: 'Asha' }, meeting_type: 'Intro call' }], counts: { upcoming: 1 } } }));
    api.listCalendarEvents.mockResolvedValue({ data: [{ id: 'e-1', summary: 'Calendar-only meeting', start: soon }] });
    renderWithAuth(<><AppShell /><Where /></>, { user: admin, path: '/agents/inbound-sdr/meetings' });
    expect(await screen.findByText('Caller Kiran · Demo')).toBeInTheDocument();
    expect(screen.queryByText('Calendar-only meeting')).not.toBeInTheDocument();
    expect(screen.queryByText('Asha · Intro call')).not.toBeInTheDocument();
    expect(api.getAppointments).toHaveBeenCalledWith(expect.objectContaining({ agent_type: 'sdr_inbound', tab: 'upcoming' }));
    expect(screen.queryByRole('button', { name: /New meeting/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Schedule campaign/ })).not.toBeInTheDocument();
  });
});

describe('every tab shows only its agent\'s data', () => {
  const open = (path) => renderWithAuth(<><AppShell /><Where /></>, { user: admin, path });
  beforeEach(() => {
    api.getDoNotCallEntries.mockResolvedValue({ data: { entries: [] } });
    api.getIntentReviewQueue.mockResolvedValue({ data: { items: [], total: 0, page: 1, page_size: 25, total_pages: 1 } });
    api.getScheduledCalls.mockResolvedValue({ data: { scheduled_calls: [] } });
    api.getCallbackHandoffCount.mockResolvedValue({ data: { open: 0 } });
    api.getProspects.mockResolvedValue({ data: { prospects: [], total: 0 } });
    api.getCallers.mockResolvedValue({ data: { callers: [], total: 0, truncated: false } });
  });

  test('Inbox: emails of this agent\'s calls', async () => {
    open('/agents/inbound-sdr/inbox');
    await waitFor(() => expect(api.listLeadEmails).toHaveBeenCalledWith(expect.objectContaining({ agent_type: 'sdr_inbound' })));
  });

  test('Inbound Callers: one row per caller from its call logs; a prospect links, any other can be added', async () => {
    api.getCallers.mockResolvedValue({ data: { total: 2, truncated: false, callers: [
      { phone: '+919876543210', name: 'Ravi Kumar', calls: 3,
        last_call: { id: 41, at: '2026-12-01T05:00:00Z', outcome: 'no_answer', intent: 'pricing_question' },
        prospect: { id: 'p-1', name: 'Ravi Kumar', lead_score: 72.5 } },
      { phone: '+919876543212', name: 'Stranger', calls: 1,
        last_call: { id: 42, at: '2026-12-01T04:00:00Z', outcome: 'answered', intent: null }, prospect: null },
    ] } });
    api.createProspect.mockResolvedValue({ data: { prospect_id: 'p-9' } });
    open('/agents/inbound-sdr/prospects');
    expect(await screen.findByRole('heading', { name: 'Callers' })).toBeInTheDocument();
    expect(api.getCallers).toHaveBeenCalledWith({ agent_type: 'sdr_inbound' });
    expect(api.getProspects).not.toHaveBeenCalled();  // built from call logs, not from prospects
    const ravi = await screen.findByTestId('caller-+919876543210');
    expect(ravi).toHaveTextContent('3');
    expect(ravi).toHaveTextContent('No answer · Pricing question');
    expect(ravi).toHaveTextContent('73');
    expect(within(ravi).getByRole('link', { name: /Open prospect/ })).toHaveAttribute('href', '/agents/inbound-sdr/prospects?prospect=p-1');
    expect(within(ravi).getAllByRole('link').map((a) => a.getAttribute('href')))
      .toContain('/agents/inbound-sdr/call-logs?call=41');  // the last call opens in Call logs
    const stranger = screen.getByTestId('caller-+919876543212');
    await userEvent.click(within(stranger).getByRole('button', { name: /Add as prospect/ }));
    await waitFor(() => expect(api.createProspect).toHaveBeenCalledWith(
      { full_name: 'Stranger', phone: '+919876543212', source: 'Inbound call' }));
    await waitFor(() => expect(api.getCallers).toHaveBeenCalledTimes(2));  // reloaded: the row now links to it
  });

  test('a caller\'s prospect opens in the same tab, in the prospect list', async () => {
    open('/agents/inbound-sdr/prospects?prospect=p-1');
    await waitFor(() => expect(api.getProspects).toHaveBeenCalled());
    expect(screen.queryByTestId('callers-page')).not.toBeInTheDocument();
  });

  test('Outbound Prospects: the list and the finder', async () => {
    open('/agents/outbound-sdr/prospects');
    expect(await screen.findByRole('tab', { name: 'Find prospects' })).toBeInTheDocument();
    await waitFor(() => expect(api.getProspects).toHaveBeenCalledWith(expect.objectContaining({ agent_type: 'sdr_outbound' })));
  });

  test.each([
    ['callbacks', () => expect(api.getScheduledCalls).toHaveBeenCalledWith({ agent_type: 'sdr_inbound' })],
    ['do-not-call', () => expect(api.getDoNotCallEntries).toHaveBeenCalledWith(expect.objectContaining({ agent_type: 'sdr_inbound' }))],
    ['intent-review', () => expect(api.getIntentReviewQueue).toHaveBeenCalledWith(expect.objectContaining({ agent_type: 'sdr_inbound', status: 'pending', page: 1 }))],
  ])('Operations %s: only this agent\'s', async (screenId, check) => {
    open(`/agents/inbound-sdr/operations/${screenId}`);
    await waitFor(check);
    // The counts on the Operations tabs are this agent's too.
    await waitFor(() => expect(api.getCallbackHandoffCount).toHaveBeenCalledWith({ agent_type: 'sdr_inbound' }));
  });
});

describe('top bar', () => {
  test('no breadcrumb (the sidebar already says where you are); search and notifications stay', async () => {
    renderWithAuth(<><AppShell /><Where /></>, { user: admin, path: '/agents/outbound-sdr/overview' });
    const bar = await screen.findByTestId('workspace-topbar');
    expect(within(bar).queryByRole('navigation', { name: 'Breadcrumb' })).not.toBeInTheDocument();
    expect(within(bar).queryByText('Overview')).not.toBeInTheDocument();
    expect(within(bar).getByRole('searchbox')).toBeInTheDocument();
  });
});

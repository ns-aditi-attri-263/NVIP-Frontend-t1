import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import CampaignBuilderPage, { PREVIEW_KEY } from '@/pages/campaignBuilder/CampaignBuilderPage';
import step2Payload from '@/pages/campaignBuilder/__fixtures__/step2Payload.json';
import * as api from '@/lib/api';
import { USERS, renderWithAuth } from '@/test/renderWithAuth';
import { pickToProspect } from '@/pages/Prospecting';
import { resetTimezoneCache } from '@/components/shared/TimezoneSelect';

jest.mock('@/lib/api', () => ({
  getProspects: jest.fn(),
  getProspectsPage: jest.fn(),
  getProspectSources: jest.fn(),
  getAssistants: jest.fn(),
  getCatalogItems: jest.fn(),
  checkCampaignSchedule: jest.fn(),
  previewCampaignOffer: jest.fn(),
  previewCampaign: jest.fn(),
  createVoiceCampaign: jest.fn(),
  getAgentInstance: jest.fn(),
  getAgentInstanceVersion: jest.fn(),
  getTimezones: jest.fn(),
}));
jest.mock('sonner', () => ({ toast: { success: jest.fn(), error: jest.fn(), info: jest.fn() } }));
const mockNavigate = jest.fn();
jest.mock('react-router-dom', () => ({ ...jest.requireActual('react-router-dom'), useNavigate: () => mockNavigate }));

beforeEach(() => {
  jest.clearAllMocks();
  resetTimezoneCache();
  sessionStorage.clear();
  // Step 1 asks the server for one page at a time (GET /api/v1/prospects?page&page_size...).
  api.getProspectsPage.mockResolvedValue({ data: { total: 2, ready_to_call: 2, prospects: [
    { prospect_id: 'p-1', full_name: 'Asha Verma', phone: '+919876543210', source: 'Trade fair' },
    { prospect_id: 'p-2', full_name: 'Ravi Kumar', phone: '+919876543211', source: 'CRM import' },
  ] } });
  api.getProspectSources.mockResolvedValue({ data: { sources: [
    { value: 'trade fair', label: 'Trade fair', count: 1 }, { value: 'crm import', label: 'CRM import', count: 1 }] } });
  api.getAssistants.mockResolvedValue({ data: [{ id: 1, name: 'Main agent', vapi_assistant_id: 'va-1', is_live: true }] });
  api.getCatalogItems.mockResolvedValue({ data: { items: [] } });
  api.checkCampaignSchedule.mockResolvedValue({ data: { warnings: [], retry_defaults: null } });
  api.createVoiceCampaign.mockResolvedValue({ data: { id: 'c-9', total_leads: 2 } });
  api.getTimezones.mockResolvedValue({ data: [
    { id: 'America/Los_Angeles', label: '(UTC−08:00) Pacific Time – America/Los_Angeles', offset_minutes: -480, common: true },
    { id: 'Asia/Kolkata', label: '(UTC+05:30) India Standard Time – Asia/Kolkata', offset_minutes: 330, common: true },
  ] });
  // The server preview (POST /api/campaigns/preview): one opening per lead, built by the server.
  api.previewCampaign.mockImplementation((body) => Promise.resolve({ data: {
    mode: 'own_assistant', first_message: `Server opening for ${body.prospect_id || 'nobody'}`, rendered_prompt: null,
    variable_values: {}, call_settings: {}, missing_required: [], warnings: [] } }));
});

// Text is set with one change event (not typed key by key) and every step waits for what it needs, so the tests
// do not depend on how fast the machine is.
const fill = (label, value) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

const toConfigure = async () => {
  const user = userEvent.setup();
  renderWithAuth(<CampaignBuilderPage />, { user: USERS.manager });
  await user.click(await screen.findByRole('checkbox', { name: 'Select Asha Verma' }));
  await user.click(screen.getByRole('checkbox', { name: 'Select Ravi Kumar' }));
  await user.click(screen.getByRole('button', { name: /Continue to configure/ }));
  // The assistant list has loaded (one assistant: a line, not a picker) before anything is validated.
  expect(await screen.findByText('Main agent')).toBeInTheDocument();
  return user;
};
const toReview = (user) => user.click(screen.getByRole('button', { name: /Continue to review/ }));
/** Open one of step 2's collapsed sections by its title. */
const openSection = async (user, testId, title) => {
  if (!screen.getByTestId(testId).hasAttribute('open')) await user.click(within(screen.getByTestId(testId)).getByText(title));
  await waitFor(() => expect(screen.getByTestId(testId)).toHaveAttribute('open'));
};

test('prospects sent from the finder stay preselected while the campaign prospect list loads', async () => {
  // What Prospecting really hands over: its picks (lib/prospectSelection), mapped at the hand-off.
  const picks = [{ id: 'p-3', name: 'Maya Prospect', phone: '+919876543212', email: null, city: 'Pune', stage: null, created_at: null }];
  renderWithAuth(<CampaignBuilderPage />, {
    user: USERS.manager,
    path: { pathname: '/voice-campaigns/new', state: { fromProspecting: picks.map(pickToProspect) } },
  });
  // The list is the server's, page by page: Maya is selected (an explicit id) whichever page she is on.
  await waitFor(() => expect(screen.getByTestId('selection-summary')).toHaveTextContent('1 selected · 1 ready to call'));
  expect(await screen.findByRole('checkbox', { name: 'Select Asha Verma' })).not.toBeChecked();
});

test('Continue is disabled while a required field is empty; the hint names the first and focuses it', async () => {
  const user = await toConfigure();
  expect(screen.getByRole('button', { name: /Continue to review/ })).toBeDisabled();
  expect(screen.getByTestId('configure-footer')).toHaveTextContent('2 prospects selected');
  await user.click(screen.getByRole('button', { name: 'Missing: Campaign name' }));
  expect(await screen.findByText('Give the campaign a name.')).toBeInTheDocument();
  await waitFor(() => expect(document.activeElement).toHaveAttribute('data-field', 'name'));
  fill(/Campaign name/, 'Named');
  await user.click(screen.getByRole('button', { name: 'Missing: Why are we calling?' }));
  await waitFor(() => expect(document.activeElement).toHaveAttribute('data-field', 'callPurpose'));
  fill(/Why are we calling/, 'Hello.');
  expect(screen.queryByTestId('first-missing')).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: /Continue to review/ })).toBeEnabled();
  expect(screen.queryByRole('heading', { name: 'Checks before launch' })).not.toBeInTheDocument();
});

test('a missing field inside a closed section: the hint opens the section and focuses the field', async () => {
  const user = await toConfigure();
  fill(/Campaign name/, 'Offer');
  fill(/Why are we calling/, 'Hello.');
  expect(screen.getByTestId('section-pitch')).not.toHaveAttribute('open');  // closed by default
  await openSection(user, 'section-pitch', 'Pitch details');
  await user.click(screen.getByRole('switch', { name: 'Mention an offer on these calls' }));
  await user.click(within(screen.getByTestId('section-pitch')).getByText('Pitch details'));  // close it again
  await waitFor(() => expect(screen.getByTestId('section-pitch')).not.toHaveAttribute('open'));
  await user.click(screen.getByRole('button', { name: 'Missing: Offer' }));
  await waitFor(() => expect(screen.getByTestId('section-pitch')).toHaveAttribute('open'));
  await waitFor(() => expect(document.activeElement).toHaveAttribute('data-field', 'offerText'));
});

test('a schedule number out of range: the hint reopens "Schedule & retries" and focuses it', async () => {
  const user = await toConfigure();
  fill(/Campaign name/, 'Retries');
  fill(/Why are we calling/, 'Hello.');
  await openSection(user, 'section-schedule', 'Schedule & retries');
  fill('Attempts per lead', '0');
  await user.click(within(screen.getByTestId('section-schedule')).getByText('Schedule & retries'));  // close it
  await waitFor(() => expect(screen.getByTestId('section-schedule')).not.toHaveAttribute('open'));
  await user.click(screen.getByRole('button', { name: 'Missing: Schedule & retries' }));
  await waitFor(() => expect(screen.getByTestId('section-schedule')).toHaveAttribute('open'));
  await waitFor(() => expect(document.activeElement).toHaveAttribute('data-field', 'config'));
});

test('the preview is hidden by default; the choice is kept for the session', async () => {
  const user = await toConfigure();
  expect(screen.queryByTestId('campaign-preview')).not.toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Show preview' }));
  const preview = screen.getByTestId('campaign-preview');
  // Preview with: the first selected lead, the other selected lead, or the sample lead.
  const pick = within(preview).getByRole('combobox', { name: 'Preview with' });
  expect(pick).toHaveDisplayValue('Asha Verma');
  expect(within(pick).getAllByRole('option').map((o) => o.textContent))
    .toEqual(['Asha Verma', 'Ravi Kumar', 'Asha at Sample Traders (sample)']);
  expect(await within(preview).findByText(/Server opening for p-1/)).toBeInTheDocument();
  await user.selectOptions(pick, 'Asha at Sample Traders (sample)');
  expect(await within(preview).findByText(/Server opening for nobody/)).toBeInTheDocument();
  expect(within(preview).getByTestId('campaign-preview-summary')).toHaveTextContent('Prospects selected2');
  expect(sessionStorage.getItem(PREVIEW_KEY)).toBe('shown');
  await user.click(screen.getByRole('button', { name: 'Hide preview' }));
  expect(screen.queryByTestId('campaign-preview')).not.toBeInTheDocument();
  expect(sessionStorage.getItem(PREVIEW_KEY)).toBe('hidden');
});

test('a remembered "shown" opens step 2 with the preview', async () => {
  sessionStorage.setItem(PREVIEW_KEY, 'shown');
  await toConfigure();
  expect(screen.getByTestId('campaign-preview')).toBeInTheDocument();
});

test('the section summaries follow the values', async () => {
  const user = await toConfigure();
  expect(screen.getByTestId('section-schedule-summary')).toHaveTextContent('Normal priority · 3 attempts · retry after 2–4 h');
  expect(screen.getByTestId('section-pitch-summary')).toHaveTextContent('0 key points · 0 objections · offer off');
  await openSection(user, 'section-schedule', 'Schedule & retries');
  fill('Priority', '8');
  fill('Attempts per lead', '1');
  expect(screen.getByTestId('section-schedule-summary')).toHaveTextContent('High priority · 1 attempt ·');
  await openSection(user, 'section-pitch', 'Pitch details');
  fill('Key points 1', 'Free samples');
  await user.click(screen.getByRole('button', { name: /Add objection/ }));
  fill('Objection 1', 'Too costly');
  await user.click(screen.getByRole('switch', { name: 'Mention an offer on these calls' }));
  expect(screen.getByTestId('section-pitch-summary')).toHaveTextContent('1 key point · 1 objection · offer on');
});

test('qualification questions: the agent\'s until edited, then the campaign\'s own, and back', async () => {
  const user = userEvent.setup();
  api.getAgentInstance.mockResolvedValue({ data: { published_version: 1 } });
  api.getAgentInstanceVersion.mockResolvedValue({ data: { version: 1, payload: { qualification_questions: ['Budget?', 'Timeline?'] } } });
  renderWithAuth(<CampaignBuilderPage />, { user: { ...USERS.manager, features: { agent_instances: true } } });
  await user.click(await screen.findByRole('checkbox', { name: 'Select Asha Verma' }));
  await user.click(screen.getByRole('button', { name: /Continue to configure/ }));
  const summary = await screen.findByTestId('section-qualification-summary');
  expect(summary).toHaveTextContent('From agent defaults · 2 questions');
  expect(screen.getByTestId('using-defaults')).toHaveTextContent('Using agent defaults');
  await openSection(user, 'section-qualification', 'Qualification questions');
  fill('Questions the agent asks 2', 'When do you buy?');
  expect(summary).toHaveTextContent('Custom · 2 questions');
  expect(screen.queryByTestId('using-defaults')).not.toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Reset to agent defaults' }));
  expect(summary).toHaveTextContent('From agent defaults · 2 questions');
  expect(screen.getByLabelText('Questions the agent asks 2')).toHaveValue('Timeline?');
});

test('calling hours: one line, edited in place; a bad window opens the editor from the hint', async () => {
  const user = await toConfigure();
  fill(/Campaign name/, 'Hours');
  fill(/Why are we calling/, 'Hello.');
  expect(screen.getByTestId('calling-hours-line')).toHaveTextContent(/^Calls any day, any time/);
  await user.click(screen.getByRole('button', { name: 'Edit calling hours' }));
  await user.click(screen.getByRole('switch', { name: 'Only call during set hours' }));
  expect(screen.getByTestId('calling-hours-line')).toHaveTextContent('Calls Mon, Tue, Wed, Thu, Fri, Sat · 10:00–19:00');
  for (const day of ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']) await user.click(screen.getByRole('button', { name: day }));
  await user.click(screen.getByRole('button', { name: 'Done calling hours' }));
  await user.click(screen.getByRole('button', { name: 'Missing: Calling hours' }));
  expect(await screen.findByText('Pick at least one calling day.')).toBeInTheDocument();
  expect(screen.getByRole('switch', { name: 'Only call during set hours' })).toBeInTheDocument();  // the editor reopened
});

test('the create body is the one the old step 2 sent (payload snapshot)', async () => {
  const user = userEvent.setup();
  api.getCatalogItems.mockResolvedValue({ data: { items: [{ id: 'cat-1', name: 'Linen' }, { id: 'cat-2', name: 'Silk' }] } });
  renderWithAuth(<CampaignBuilderPage />, { user: { ...USERS.manager, tenant: { tenant_id: 't-1', name: 'Acme', default_timezone: 'Asia/Kolkata' } } });
  await user.click(await screen.findByRole('checkbox', { name: 'Select Asha Verma' }));
  await user.click(screen.getByRole('button', { name: /Continue to configure/ }));
  expect(await screen.findByText('Main agent')).toBeInTheDocument();
  fill(/Campaign name/, 'Diwali bulk orders');
  await user.click(screen.getByRole('radio', { name: 'Send a brochure' }));
  fill(/Why are we calling/, 'You asked about bulk linen.');
  await user.click(await screen.findByRole('checkbox', { name: 'Silk' }));
  await user.click(screen.getByRole('button', { name: 'Edit calling hours' }));
  await user.click(screen.getByRole('switch', { name: 'Only call during set hours' }));
  await openSection(user, 'section-schedule', 'Schedule & retries');
  fill('Priority', '8');
  fill('Attempts per lead', '2');
  fill('Calls at once', '4');
  await openSection(user, 'section-pitch', 'Pitch details');
  fill(/How the agent names it/, 'our festive bulk-order offer');
  fill(/Value proposition/, 'Mill prices');
  fill('Key points 1', 'Free samples');
  await user.click(screen.getByRole('button', { name: /Add objection/ }));
  fill('Objection 1', 'Too costly');
  fill('Answer 1', 'Mill prices');
  await user.click(screen.getByRole('button', { name: /Add a phrase/ }));
  fill('Never say 1', 'guarantee');
  await user.click(screen.getByRole('switch', { name: 'Mention an offer on these calls' }));
  fill(/^Offer/, '10% off first order');
  await toReview(user);
  await user.click(await screen.findByRole('button', { name: 'Launch now' }));
  await waitFor(() => expect(api.createVoiceCampaign).toHaveBeenCalled());
  expect(api.createVoiceCampaign.mock.calls[0][0]).toEqual(step2Payload);
});

test('offer off: its fields are hidden; launch sends goal, priority and the brief with the offer disabled', async () => {
  const user = await toConfigure();
  expect(screen.queryByLabelText(/^Offer/)).not.toBeInTheDocument();
  fill(/Campaign name/, 'Diwali camp');
  fill(/Why are we calling/, 'You asked about a service.');
  fill('Key points 1', 'Free inspection');
  await toReview(user);
  expect(await screen.findByRole('heading', { name: 'Checks before launch' })).toBeInTheDocument();
  expect(screen.getAllByTestId('sample-opening')).toHaveLength(2);
  // Each sample opening is the server's, for that lead (no opening is rendered in the browser).
  expect(await screen.findByText('“Server opening for p-1”')).toBeInTheDocument();
  const previewed = api.previewCampaign.mock.calls.map(([b]) => b);
  expect(previewed.some((b) => b.prospect_id === 'p-2' && b.brief?.call_purpose === 'You asked about a service.'
    && b.assistant_id === 'va-1' && b.goal === 'book_meeting')).toBe(true);
  expect(screen.getByText('2 ready')).toBeInTheDocument();

  await user.click(screen.getByRole('button', { name: 'Launch now' }));
  const body = api.createVoiceCampaign.mock.calls[0][0];
  expect(body).toMatchObject({
    name: 'Diwali camp', description: 'You asked about a service.', assistant_id: 'va-1', start: 'now',
    prospect_ids: ['p-1', 'p-2'], goal: 'book_meeting', priority: null,
    brief: { call_purpose: 'You asked about a service.', key_points: ['Free inspection'], qualification_overrides: [],
      offer: { enabled: false, text: null, valid_until: null, when_to_mention: null } },
  });
  // The backend writes the old pitch fields from the brief.
  expect(body).not.toHaveProperty('pitch');
  expect(body).not.toHaveProperty('announce_to_leads');
  await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith('/voice-campaigns/c-9'));
});

test('all four goals can be chosen; the goal is sent', async () => {
  const user = await toConfigure();
  for (const name of [/Send a brochure/, /Arrange a callback/, /Qualify only/]) {
    expect(screen.getByRole('radio', { name })).toBeEnabled();
  }
  expect(screen.getByRole('radio', { name: /Book a meeting/ })).toBeChecked();
  expect(screen.getByTestId('goal-help')).toBeInTheDocument();  // the chosen goal's description only
  await user.click(screen.getByRole('radio', { name: /Arrange a callback/ }));
  expect(screen.getByRole('radio', { name: /Arrange a callback/ })).toBeChecked();
  fill(/Campaign name/, 'Callbacks');
  fill(/Why are we calling/, 'Following up.');
  await toReview(user);
  await user.click(await screen.findByRole('button', { name: 'Launch now' }));
  await waitFor(() => expect(api.createVoiceCampaign).toHaveBeenCalled());
  expect(api.createVoiceCampaign.mock.calls[0][0].goal).toBe('callback');
});

test('Prospecting hands over its picks in the builder\'s prospect shape', () => {
  expect(pickToProspect({ id: 'p-3', name: 'Maya Prospect', phone: '+91', email: 'm@x.co', city: 'Pune', stage: 'new', created_at: 't' }))
    .toEqual({ prospect_id: 'p-3', full_name: 'Maya Prospect', phone: '+91', email: 'm@x.co', city: 'Pune', stage: 'new', created_at: 't' });
});

test('shared assistants on: no assistant is chosen or sent', async () => {
  const user = userEvent.setup();
  api.getAgentInstance.mockResolvedValue({ data: { published_version: 1 } });
  api.getAgentInstanceVersion.mockResolvedValue({ data: { version: 1, payload: { persona: { name: 'Riya' } } } });
  renderWithAuth(<CampaignBuilderPage />, { user: { ...USERS.manager, features: { agent_instances: true, shared_assistants: true } } });
  await user.click(await screen.findByRole('checkbox', { name: 'Select Asha Verma' }));
  await user.click(screen.getByRole('button', { name: /Continue to configure/ }));
  expect(await screen.findByText(/platform shared assistant/)).toBeInTheDocument();
  fill(/Campaign name/, 'Shared');
  fill(/Why are we calling/, 'Hello.');
  await toReview(user);
  await user.click(await screen.findByRole('button', { name: 'Launch now' }));
  await waitFor(() => expect(api.createVoiceCampaign).toHaveBeenCalled());
  expect(api.createVoiceCampaign.mock.calls[0][0]).not.toHaveProperty('assistant_id');
});

describe('the campaign timezone', () => {
  // The browser says Berlin; that must never reach the API.
  let browserZone;
  beforeEach(() => {
    const real = Intl.DateTimeFormat.prototype.resolvedOptions;
    browserZone = jest.spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions')
      .mockImplementation(function resolved() { return { ...real.call(this), timeZone: 'Europe/Berlin' }; });
  });
  afterEach(() => browserZone.mockRestore());

  const launch = async (account) => {
    const user = userEvent.setup();
    renderWithAuth(<CampaignBuilderPage />, { user: account });
    await user.click(await screen.findByRole('checkbox', { name: 'Select Asha Verma' }));
    await user.click(screen.getByRole('button', { name: /Continue to configure/ }));
    expect(await screen.findByText('Main agent')).toBeInTheDocument();
    fill(/Campaign name/, 'Zones');
    fill(/Why are we calling/, 'Hello.');
    return user;
  };

  test("starts in the tenant's timezone and sends it, never the browser's", async () => {
    const user = await launch({ ...USERS.manager, tenant: { tenant_id: 't-1', name: 'Acme', default_timezone: 'America/Los_Angeles' } });
    await openSection(user, 'section-schedule', 'Schedule & retries');
    expect(await screen.findByRole('combobox', { name: 'Campaign timezone' }))
      .toHaveTextContent('(UTC−08:00) Pacific Time – America/Los_Angeles');
    await toReview(user);
    await user.click(await screen.findByRole('button', { name: 'Launch now' }));
    await waitFor(() => expect(api.createVoiceCampaign).toHaveBeenCalled());
    expect(api.createVoiceCampaign.mock.calls[0][0].timezone).toBe('America/Los_Angeles');
  });

  test("without a known tenant timezone none is sent (the backend uses the tenant's)", async () => {
    const user = await launch(USERS.manager);
    await toReview(user);
    await user.click(await screen.findByRole('button', { name: 'Launch now' }));
    await waitFor(() => expect(api.createVoiceCampaign).toHaveBeenCalled());
    expect(api.createVoiceCampaign.mock.calls[0][0]).not.toHaveProperty('timezone');
    expect(JSON.stringify(api.createVoiceCampaign.mock.calls[0][0])).not.toContain('Europe/Berlin');
  });
});

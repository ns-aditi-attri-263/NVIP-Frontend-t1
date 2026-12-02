import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route } from 'react-router-dom';
import AgentConfigPage, { AgentConfigEditor } from '@/pages/agentConfig/AgentConfigPage';
import * as api from '@/lib/api';
import { USERS, renderWithAuth } from '@/test/renderWithAuth';
import { resetOpeningLineGuides } from '@/lib/openingLines';

jest.mock('@/lib/api', () => ({
  getAgentInstance: jest.fn(),
  getAgentInstanceVersion: jest.fn(),
  createAgentInstanceDraft: jest.fn(),
  updateAgentInstanceDraft: jest.fn(),
  discardAgentInstanceDraft: jest.fn(),
  publishAgentInstanceVersion: jest.fn(),
  rebaseAgentInstanceDraft: jest.fn(),
  restoreAgentInstanceVersion: jest.fn(),
  getBusinessProfile: jest.fn(),
  updateBusinessProfile: jest.fn(),
  listOwnPhoneNumbers: jest.fn(),
  getCatalogItems: jest.fn(),
  getCatalogSettings: jest.fn(),
  getBuilderLanguages: jest.fn(),
  previewAgentInstance: jest.fn(),
  suggestOpeningLine: jest.fn(),
  getOpeningLineGuide: jest.fn(),
}));
jest.mock('sonner', () => ({ toast: { success: jest.fn(), error: jest.fn(), info: jest.fn() } }));

const ON = { features: { agent_instances: true, shared_assistants: false } };
const admin = { ...USERS.tenant_admin, ...ON };
const manager = { ...USERS.manager, ...ON };

const payload = (patch = {}) => ({
  schema_version: 1, source: {}, persona: { name: 'Riya', gender: 'female' }, languages: { primary: 'en', supported: [] },
  tone: 'friendly', qualification_questions: ['Budget?', 'Timeline?', 'Decision maker?'],
  opener: { first_message: 'Hi {{lead_first_name}}' }, calendar: { booking_enabled: false, meeting_types: [] },
  guardrails: {}, call_behaviour: {}, calling: { window: null, max_attempts_per_lead: 3 }, ...patch,
});

const VERSIONS = {
  2: { id: 'v2', version: 2, status: 'superseded', payload: payload() },
  4: { id: 'v4', version: 4, status: 'published', payload: payload({ tone: 'calm' }) },
  // The user's draft, made from version 2: gender and tone edited.
  5: { id: 'v5', version: 5, status: 'draft', base_version: 2, payload: payload({ tone: 'energetic', persona: { name: 'Riya', gender: 'male' } }) },
};
const at = '2026-11-17T10:00:00Z';
const INSTANCE = {
  id: 'i-1', agent_type: 'sdr_outbound', status: 'active', current_version: 5, published_version: 4, published_version_id: 'v4',
  draft_version: 5, created_at: at, updated_at: at,
  versions: [5, 4, 2].map((n) => ({ ...VERSIONS[n], payload: undefined, created_at: at, created_by: 2, created_by_name: 'Tara Admin' })),
};
// What the server preview answers (POST /api/v1/agent-instances/{type}/preview): shown as is, never rendered here.
const SERVER_PREVIEW = {
  mode: 'shared', first_message: 'Hi Asha, this is Riya from Acme Motors. Is now a good time?',
  tenant_sections: { agent_name: { label: 'Agent name', value: 'Riya' } },
  call_settings: { transcriber: { language: 'en' }, maxDurationSeconds: 480 },
  caller_id: { source: 'tenant_number', number: '+911234567890' },
  missing_required: [{ code: 'agent_not_ready', label: 'The agent is missing details every call needs', fields: ['call_purpose'] }],
  warnings: ['Sample lead: Asha at Sample Traders (made up).'],
};
const STALE = { response: { status: 409, data: { detail: { code: 'stale_draft', base_version: 2, published_version: 4, message: 'stale' } } } };

beforeEach(() => {
  jest.clearAllMocks();
  resetOpeningLineGuides(); // the guide is cached per session
  api.getAgentInstance.mockResolvedValue({ data: INSTANCE });
  api.getAgentInstanceVersion.mockImplementation((type, n) => Promise.resolve({ data: { ...VERSIONS[n], created_at: at } }));
  api.getBusinessProfile.mockResolvedValue({ data: { company_name: 'Acme Motors', locations: [], source: 'api',
    updated_at: at, updated_by_name: 'Tara Admin' } });
  api.listOwnPhoneNumbers.mockResolvedValue({ data: [
    { id: 'n-1', vapi_phone_number_id: 'pn-1', phone_number: null, label: 'Sales', inbound_mode: 'fixed', assistant_name: null },
  ] });
  api.getCatalogItems.mockResolvedValue({ data: { items: [] } });
  api.getCatalogSettings.mockResolvedValue({ data: { currency: 'INR', price_format: 'indian' } });
  // As GET /api/v1/assistant-builder/languages answers: `name` is the English name (there is no english_name).
  api.getBuilderLanguages.mockResolvedValue({ data: [
    { code: 'en', name: 'English', native_name: 'English', status: 'approved', direction: 'ltr' },
    { code: 'fr', name: 'French', native_name: 'Français', status: 'approved', direction: 'ltr' },
  ] });
  api.previewAgentInstance.mockResolvedValue({ data: SERVER_PREVIEW });
  api.updateAgentInstanceDraft.mockImplementation((type, n, p) => Promise.resolve({ data: { version: n, payload: p } }));
  api.getOpeningLineGuide.mockResolvedValue({ data: { language: 'en', tips: { target: ['Say who is calling first.'], en: [] },
    example: 'Hi Sam', template: 'Hi', allowed_variables: ['lead_first_name'], recommended_variables: ['lead_first_name'], max_length: 500 } });
});

describe('the suggested opening line', () => {
  test('the languages are named: the select and the "Can switch to" chips say French, not fr', async () => {
    renderEditor(admin);
    const nav = await screen.findByRole('navigation', { name: /Configuration|Setup steps/ });
    await userEvent.click(within(nav).getByRole('button', { name: /Agent identity/ }));
    const select = await screen.findByLabelText('Primary language');
    await waitFor(() => expect(within(select).getByRole('option', { name: 'French' })).toHaveValue('fr'));
    expect(within(select).getByRole('option', { name: 'English' })).toHaveValue('en');
    expect(within(select).queryByRole('option', { name: 'fr' })).not.toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: 'French' })).toBeInTheDocument();
  });

  test('opening an existing draft on the identity step asks for no suggestion (the guide only)', async () => {
    renderEditor(admin);
    const nav = await screen.findByRole('navigation', { name: /Configuration|Setup steps/ });
    await userEvent.click(within(nav).getByRole('button', { name: /Agent identity/ }));
    expect(await screen.findByLabelText('Opening line')).toHaveValue('Hi {{lead_first_name}}');
    await waitFor(() => expect(api.getOpeningLineGuide).toHaveBeenCalledWith('sdr_outbound', 'en'));
    await act(() => new Promise((r) => setTimeout(r, 400))); // past the suggestion debounce
    expect(api.suggestOpeningLine).not.toHaveBeenCalled();
    expect(api.updateAgentInstanceDraft).not.toHaveBeenCalled();
  });
});

const renderEditor = (user) => renderWithAuth(<AgentConfigEditor agentType="sdr_outbound" user={user} />, { user });

describe('publishing a stale draft', () => {
  test('409 stale_draft opens the dialog with both version numbers', async () => {
    api.publishAgentInstanceVersion.mockRejectedValueOnce(STALE);
    renderEditor(admin);
    await userEvent.click(await screen.findByRole('button', { name: 'Publish' }));
    const dialog = await screen.findByTestId('stale-draft-dialog');
    expect(dialog).toHaveTextContent('This agent was published elsewhere (version 4) after you started this draft (based on version 2).');
    expect(api.publishAgentInstanceVersion).toHaveBeenCalledWith('sdr_outbound', 5, { force: false });
  });

  test('Rebase: a fresh draft, the user\'s edits re-applied, fields changed in both highlighted', async () => {
    api.publishAgentInstanceVersion.mockRejectedValueOnce(STALE);
    api.rebaseAgentInstanceDraft.mockResolvedValue({ data: {
      draft: { id: 'v6', version: 6, status: 'draft', base_version: 4, payload: VERSIONS[4].payload },
      replaced_version: 5, previous_payload: VERSIONS[5].payload,
    } });
    renderEditor(admin);
    await userEvent.click(await screen.findByRole('button', { name: 'Publish' }));
    await userEvent.click(within(await screen.findByTestId('stale-draft-dialog')).getByRole('button', { name: 'Rebase' }));

    await waitFor(() => expect(api.rebaseAgentInstanceDraft).toHaveBeenCalledWith('sdr_outbound', 5));
    // The old draft's base (version 2) tells which fields the user edited.
    expect(api.getAgentInstanceVersion).toHaveBeenCalledWith('sdr_outbound', 2);
    await waitFor(() => expect(api.updateAgentInstanceDraft).toHaveBeenCalledWith('sdr_outbound', 6, expect.objectContaining({
      tone: 'energetic', persona: { name: 'Riya', gender: 'male' },
    })));
    expect(await screen.findByTestId('rebase-note')).toHaveTextContent('Your draft now starts from version 4');
    expect(screen.getByTestId('rebase-note')).toHaveTextContent('1 were also changed in that version');
    // The tone was changed in version 4 too: highlighted on the identity step, which opens.
    expect(await screen.findByTestId('field-conflict')).toHaveTextContent('calm');
    expect(api.publishAgentInstanceVersion).toHaveBeenCalledTimes(1);
  });

  test('Publish anyway (Tenant Admin): confirms the overwritten version, then force=true', async () => {
    api.publishAgentInstanceVersion.mockRejectedValueOnce(STALE).mockResolvedValueOnce({ data: VERSIONS[5] });
    renderEditor(admin);
    await userEvent.click(await screen.findByRole('button', { name: 'Publish' }));
    const dialog = await screen.findByTestId('stale-draft-dialog');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Publish anyway' }));
    expect(await screen.findByText('Overwrite version 4?')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Overwrite version 4' }));
    await waitFor(() => expect(api.publishAgentInstanceVersion).toHaveBeenLastCalledWith('sdr_outbound', 5, { force: true }));
    // shared_assistants is off for this tenant.
    expect(await screen.findByText('Saved. Your calls still use the Assistant builder configuration.')).toBeInTheDocument();
  });

  test('a Manager may rebase but is not offered Publish anyway', async () => {
    api.publishAgentInstanceVersion.mockRejectedValueOnce(STALE);
    renderEditor(manager);
    await userEvent.click(await screen.findByRole('button', { name: 'Publish' }));
    const dialog = await screen.findByTestId('stale-draft-dialog');
    expect(within(dialog).getByRole('button', { name: 'Rebase' })).toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: 'Publish anyway' })).not.toBeInTheDocument();
  });

  test('Cancel closes the dialog and publishes nothing', async () => {
    api.publishAgentInstanceVersion.mockRejectedValueOnce(STALE);
    renderEditor(admin);
    await userEvent.click(await screen.findByRole('button', { name: 'Publish' }));
    await userEvent.click(within(await screen.findByTestId('stale-draft-dialog')).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByTestId('stale-draft-dialog')).not.toBeInTheDocument());
    expect(api.publishAgentInstanceVersion).toHaveBeenCalledTimes(1);
    expect(api.rebaseAgentInstanceDraft).not.toHaveBeenCalled();
  });
});

describe('publishing', () => {
  test('shared_assistants on: "Live on your next calls"', async () => {
    api.publishAgentInstanceVersion.mockResolvedValue({ data: VERSIONS[5] });
    renderEditor({ ...admin, features: { agent_instances: true, shared_assistants: true } });
    await userEvent.click(await screen.findByRole('button', { name: 'Publish' }));
    expect(await screen.findByText('Live on your next calls.')).toBeInTheDocument();
  });

  test('a 422 is shown on its field, with the server\'s message, and focus moves there', async () => {
    api.publishAgentInstanceVersion.mockRejectedValue({ response: { status: 422, data: { detail: [
      { loc: ['body', 'payload', 'persona', 'name'], msg: 'String should have at most 60 characters' },
    ] } } });
    renderEditor(admin);
    await userEvent.click(await screen.findByRole('button', { name: 'Publish' }));
    expect(await screen.findByText('String should have at most 60 characters')).toBeInTheDocument();
    await waitFor(() => expect(document.activeElement).toHaveAttribute('data-field', 'persona.name'));
  });

  test('version history: gaps in the numbers are fine; author names come from the API', async () => {
    renderEditor(admin);
    await userEvent.click(await screen.findByRole('button', { name: /Versions/ }));  // the header's dropdown
    // The compact list: the open draft is "Editing", the published version "Live"; while a draft is open an older
    // version cannot be restored, so it shows as superseded.
    expect(await screen.findByTestId('version-5')).toHaveTextContent('Draft 5');
    expect(screen.getByTestId('version-5')).toHaveTextContent('Editing');
    expect(screen.getByTestId('version-4')).toHaveTextContent('Live');
    expect(screen.getByTestId('version-2')).toHaveTextContent('Superseded');
    expect(screen.queryByRole('button', { name: /Restore/ })).not.toBeInTheDocument();
    expect(screen.queryByTestId('version-3')).not.toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId('version-4')).toHaveTextContent('Tara Admin'));
  });
});

describe('feature gating', () => {
  const route = (user) => renderWithAuth(<p>other</p>, {
    user, path: '/agents/sdr_outbound',
    routes: [<Route key="c" path="/agents/:agentType" element={<AgentConfigPage />} />],
  });

  test('agent_instances off: the Assistant builder path, no API call', () => {
    route({ ...USERS.tenant_admin, features: { agent_instances: false } });
    expect(screen.getByText("Agent configuration isn't enabled for your account")).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open the Assistant builder' })).toHaveAttribute('href', '/voice_agent?tab=create');
    expect(api.getAgentInstance).not.toHaveBeenCalled();
  });

  test('a Sales Rep is told who sets up agents', () => {
    route({ ...USERS.rep, ...ON });
    expect(screen.getByText('Managers and Tenant Admins set up agents')).toBeInTheDocument();
    expect(api.getAgentInstance).not.toHaveBeenCalled();
  });

  test('a 403 from the routes shows "not enabled", not a broken page', async () => {
    api.getAgentInstance.mockRejectedValue({ response: { status: 403, data: { detail: 'This feature is switched off for your organisation' } } });
    route(admin);
    expect(await screen.findByText("Agent configuration isn't enabled for your account")).toBeInTheDocument();
    expect(screen.getByText('This feature is switched off for your organisation')).toBeInTheDocument();
  });

  test('Start setup: a 403 from creating the draft means the agent type is not in the plan', async () => {
    api.getAgentInstance.mockRejectedValue({ response: { status: 404 } });
    api.createAgentInstanceDraft.mockRejectedValue({ response: { status: 403, data: { detail: 'Your tenant may not use this agent type' } } });
    renderWithAuth(<AgentConfigEditor agentType="sdr_inbound" user={admin} />, { user: admin });
    await userEvent.click(await screen.findByRole('button', { name: 'Start setup' }));
    expect(await screen.findByText("Inbound SDR isn't in your plan")).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'See plans' })).toHaveAttribute('href', '/billing');
  });

  test('Start setup: a 409 opens the draft that is already open', async () => {
    api.getAgentInstance.mockResolvedValueOnce({ data: { ...INSTANCE, draft_version: null, versions: INSTANCE.versions.slice(1) } });
    api.createAgentInstanceDraft.mockRejectedValue({ response: { status: 409, data: { detail: 'This agent already has an open draft' } } });
    renderEditor(admin);
    await userEvent.click(await screen.findByRole('button', { name: 'Edit configuration' }));
    expect(await screen.findByTestId('config-state')).toHaveTextContent('Draft 5 · from v2');
    await userEvent.click(screen.getByRole('button', { name: /Versions/ }));
    expect(await screen.findByRole('button', { name: 'Discard draft' })).toBeInTheDocument();
  });
});

describe('product catalog', () => {
  const ITEMS = [1, 2, 3].map((n) => ({ id: `p-${n}`, name: `Model ${n}`, category: 'SUV', price: n * 1000000, active: true }));

  test('it is not a configuration tab any more (it lives in the agent sidebar)', async () => {
    renderEditor(admin);
    await screen.findByTestId('config-tab-business');
    expect(screen.queryByTestId('config-tab-catalog')).not.toBeInTheDocument();
  });

  test('inbound: featured products are ticked in Inbound calls → Advanced', async () => {
    api.getCatalogItems.mockResolvedValue({ data: { items: ITEMS } });
    renderWithAuth(<AgentConfigEditor agentType="sdr_inbound" user={admin} />, { user: admin });
    await userEvent.click(await screen.findByTestId('config-tab-inbound'));
    const advanced = screen.getByTestId('advanced-inbound');
    expect(advanced).not.toHaveAttribute('open');  // closed by default
    const box = await within(advanced).findByRole('checkbox', { name: 'Feature Model 1', hidden: true });
    await userEvent.click(within(advanced).getByText('Advanced · optional'));
    await userEvent.click(box);
    expect(box).toBeChecked();
  });
});

describe('business details (step 1)', () => {
  const openBusiness = async (user) => {
    renderEditor(user);
    await userEvent.click(await screen.findByTestId('config-tab-business'));
  };

  test('a Tenant Admin edits and saves the profile; who changed it last is shown', async () => {
    api.updateBusinessProfile.mockResolvedValue({ data: { company_name: 'Apex Motors', locations: [], source: 'api',
      updated_at: at, updated_by_name: 'Tara Admin' } });
    await openBusiness(admin);
    expect(screen.getByTestId('agent-config')).toHaveClass('ops');
    expect(await screen.findByTestId('last-changed')).toHaveTextContent('Last changed by Tara Admin ·');
    const name = screen.getByLabelText('Company name');
    expect(screen.getByRole('button', { name: 'Save business details' })).toBeInTheDocument();
    await waitFor(() => expect(name).toHaveValue('Acme Motors'));
    await userEvent.clear(name);
    await userEvent.type(name, 'Apex Motors');
    await userEvent.click(screen.getByRole('button', { name: 'Save business details' }));
    await waitFor(() => expect(api.updateBusinessProfile).toHaveBeenCalledWith(expect.objectContaining({ company_name: 'Apex Motors' })));
  });

  test('edits are saved when the user moves to another tab without pressing Save; a refused save stays on the tab', async () => {
    api.updateBusinessProfile
      .mockRejectedValueOnce({ response: { status: 422, data: { detail: 'Invalid website' } } })
      .mockResolvedValue({ data: { company_name: 'Apex Motors', locations: [], source: 'api', updated_at: at } });
    await openBusiness(admin);
    const name = screen.getByLabelText('Company name');
    await waitFor(() => expect(name).toHaveValue('Acme Motors'));
    expect(screen.queryByTestId('business-unsaved')).not.toBeInTheDocument();
    await userEvent.clear(name);
    await userEvent.type(name, 'Apex Motors');
    expect(screen.getByTestId('business-unsaved')).toBeInTheDocument();
    await userEvent.click(screen.getByTestId('config-tab-identity'));
    await waitFor(() => expect(api.updateBusinessProfile).toHaveBeenCalledTimes(1));
    expect(screen.getByLabelText('Company name')).toHaveValue('Apex Motors'); // refused: still here, edits kept
    await userEvent.click(screen.getByTestId('config-tab-identity'));
    await waitFor(() => expect(api.updateBusinessProfile).toHaveBeenLastCalledWith(expect.objectContaining({ company_name: 'Apex Motors' })));
    await waitFor(() => expect(screen.queryByLabelText('Company name')).not.toBeInTheDocument());
  });

  test('Publish also saves unsaved business details', async () => {
    api.updateBusinessProfile.mockResolvedValue({ data: { company_name: 'Apex Motors', locations: [], source: 'api', updated_at: at } });
    await openBusiness(admin);
    const name = screen.getByLabelText('Company name');
    await waitFor(() => expect(name).toHaveValue('Acme Motors'));
    await userEvent.clear(name);
    await userEvent.type(name, 'Apex Motors');
    await userEvent.click(screen.getByRole('button', { name: 'Publish' }));
    await waitFor(() => expect(api.updateBusinessProfile).toHaveBeenCalledWith(expect.objectContaining({ company_name: 'Apex Motors' })));
  });

  test('a Manager reads it; numbers not synced from Vapi say so', async () => {
    await openBusiness(manager);
    expect(await screen.findByText('Your Tenant Admin edits these details.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save business details' })).not.toBeInTheDocument();
    expect(await screen.findByTestId('own-numbers')).toHaveTextContent('number not synced yet');
  });
});

describe('layout', () => {
  test('header, tabs, the one-line paused bar and the preview of what the agent will say', async () => {
    renderEditor(admin);
    expect(await screen.findByRole('heading', { name: 'Configuration' })).toBeInTheDocument();
    expect(screen.getByTestId('config-state')).toHaveTextContent('Draft 5');
    const tabs = within(screen.getByRole('navigation', { name: 'Configuration' })).getAllByRole('button').map((b) => b.getAttribute('data-testid'));
    expect(tabs).toEqual(['config-tab-business', 'config-tab-identity', 'config-tab-campaign_defaults', 'config-tab-actions',
      'config-tab-rules', 'config-tab-review']);
    // No inner steps column, no "viewing the live version" box, no Next.
    expect(screen.queryByText(/You are viewing the live version/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Next:/ })).not.toBeInTheDocument();
    const preview = screen.getByTestId('agent-preview');
    expect(preview).toHaveTextContent('What the agent will say');
    await waitFor(() => expect(api.previewAgentInstance).toHaveBeenCalledWith('sdr_outbound', { version_n: 5 }), { timeout: 2000 });
    expect(await within(preview).findByText('“Hi Asha, this is Riya from Acme Motors. Is now a good time?”')).toBeInTheDocument();
    expect(within(preview).getByText('8 min')).toBeInTheDocument();
    expect(within(preview).getByText('Sample lead: Asha at Sample Traders (made up).')).toBeInTheDocument();
    // What is missing is no longer a box in the panel: one amber line under the tabs, with the tab that fixes it.
    expect(within(preview).queryByTestId('required-checklist')).not.toBeInTheDocument();
    const bar = await screen.findByTestId('paused-bar');
    expect(bar).toHaveTextContent('Calls are paused: The agent is missing details every call needs (call_purpose), then publish.');
    await userEvent.click(within(bar).getByRole('button', { name: 'Fix in Agent identity →' }));
    expect(screen.getByTestId('config-tab-identity')).toHaveAttribute('aria-current', 'page');
    expect(screen.getByTestId('config-tab-identity')).toHaveAttribute('data-state', 'missing');
    expect(screen.getByTestId('config-tab-business')).toHaveAttribute('data-state', 'complete');
  });

  test('the preview can be hidden; the choice is kept for the session', async () => {
    sessionStorage.clear();
    const { unmount } = renderEditor(admin);
    await userEvent.click(await screen.findByRole('button', { name: 'Hide preview' }));
    expect(screen.queryByTestId('agent-preview')).not.toBeInTheDocument();
    unmount();
    renderEditor(admin);
    expect(await screen.findByRole('button', { name: 'Show preview' })).toBeInTheDocument();
    expect(screen.queryByTestId('agent-preview')).not.toBeInTheDocument();
    sessionStorage.clear();
  });
});

describe('tab completeness and Advanced', () => {
  test('a tab with a field publishing refuses gets the amber dot; the others a tick', async () => {
    api.getAgentInstanceVersion.mockImplementation((type, n) => Promise.resolve({ data: { ...VERSIONS[n], created_at: at,
      payload: n === 5 ? payload({ persona: { name: '', gender: 'female' } }) : VERSIONS[n].payload } }));
    renderEditor(admin);
    await waitFor(() => expect(screen.getByTestId('config-tab-identity')).toHaveAttribute('data-state', 'missing'));
    expect(screen.getByTestId('config-tab-campaign_defaults')).toHaveAttribute('data-state', 'complete');
    await userEvent.click(screen.getByTestId('config-tab-review'));
    expect(screen.getByTestId('review-identity')).toHaveTextContent('Give the agent a name');
    expect(screen.getByTestId('review-campaign_defaults')).toHaveTextContent('Ready');
    expect(within(screen.getByTestId('agent-config')).getAllByRole('button', { name: 'Publish' }).at(-1)).toBeDisabled();
  });

  test('Advanced is closed by default and opens by itself when a field inside it has an error', async () => {
    api.updateAgentInstanceDraft.mockRejectedValue({ response: { status: 422, data: { detail: [
      { loc: ['body', 'payload', 'call_behaviour', 'max_duration_seconds'], msg: 'between 60 and 1800' }] } } });
    renderEditor(admin);
    await userEvent.click(await screen.findByTestId('config-tab-identity'));
    const advanced = screen.getByTestId('advanced-identity');
    expect(advanced).not.toHaveAttribute('open');
    await userEvent.type(screen.getByLabelText(/^Agent name/), 'x');
    await waitFor(() => expect(api.updateAgentInstanceDraft).toHaveBeenCalled(), { timeout: 3000 });
    await waitFor(() => expect(screen.getByTestId('advanced-identity')).toHaveAttribute('open'));
    expect(screen.getByTestId('save-status')).toHaveTextContent("Couldn't save. Retry");
  });

  test('Reset tab to live asks first, then only that tab takes the live values', async () => {
    renderEditor(admin);
    await userEvent.click(await screen.findByTestId('config-tab-identity'));
    const name = screen.getByLabelText(/^Agent name/);
    await userEvent.clear(name);
    await userEvent.type(name, 'Zed');
    await userEvent.click(screen.getByRole('button', { name: 'Reset tab to live' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Reset tab' }));
    await waitFor(() => expect(screen.getByLabelText(/^Agent name/)).toHaveValue(VERSIONS[4].payload.persona.name));
  });
});

describe('inbound tabs', () => {
  test('Inbound calls replaces Campaign defaults; its opening line is the new-caller greeting', async () => {
    renderWithAuth(<AgentConfigEditor agentType="sdr_inbound" user={admin} />, { user: admin });
    await screen.findByTestId('config-tab-business');
    expect(screen.queryByTestId('config-tab-campaign_defaults')).not.toBeInTheDocument();
    expect(screen.getByTestId('config-tab-inbound')).toBeInTheDocument();
    await userEvent.click(screen.getByTestId('config-tab-identity'));
    expect(screen.queryByTestId('default-call-reason')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Opening line')).toBeInTheDocument();
    expect(screen.getByLabelText('Greeting for a known caller', { selector: 'textarea' })).toBeInTheDocument();
  });
});

describe('Agent identity → Advanced', () => {
  test('the card has a dropdown arrow that turns when it opens', async () => {
    renderEditor(admin);
    await userEvent.click(await screen.findByTestId('config-tab-identity'));
    const advanced = screen.getByTestId('advanced-identity');
    const chevron = within(advanced).getByTestId('advanced-chevron');
    expect(chevron.getAttribute('class')).not.toContain('rotate-180');
    await userEvent.click(within(advanced).getByText('Advanced · optional'));
    await waitFor(() => expect(within(advanced).getByTestId('advanced-chevron').getAttribute('class')).toContain('rotate-180'));
  });

  test('the voice shown is the one calls use for the chosen language and "Speaks as"', async () => {
    api.previewAgentInstance.mockResolvedValue({ data: { ...SERVER_PREVIEW,
      call_settings: { ...SERVER_PREVIEW.call_settings, voice: { provider: '11labs', voiceId: 'burt' } } } });
    renderEditor(admin);
    await userEvent.click(await screen.findByTestId('config-tab-identity'));
    await waitFor(() => expect(screen.getByTestId('voice-name')).toHaveTextContent('11labs · burt'), { timeout: 2000 });
    expect(screen.getByTestId('voice-for')).toHaveTextContent('For English · Male');  // draft 5: English, male
  });

  test('an empty style field says what applies instead of "Not set"', async () => {
    renderEditor(admin);
    await userEvent.click(await screen.findByTestId('config-tab-identity'));
    expect(within(screen.getByLabelText('Sales approach')).getByRole('option', { name: 'Platform default' })).toBeInTheDocument();
    expect(screen.getByLabelText('Max call length (seconds)')).toHaveAttribute('placeholder', 'Platform default');
  });
});

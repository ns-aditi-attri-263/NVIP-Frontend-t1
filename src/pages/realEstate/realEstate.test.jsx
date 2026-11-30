import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { RealEstateRoute } from '@/pages/realEstate/RealEstateAgent';
import * as api from '@/lib/api';
import { callRefusal, formProblem, knowledgeBaseProblem } from '@/lib/realEstate';
import { USERS, renderWithAuth } from '@/test/renderWithAuth';

jest.mock('@/lib/api', () => ({
  listAvailableAgents: jest.fn(),
  listRealEstateCalls: jest.fn(),
  getRealEstateCall: jest.fn(),
  startRealEstateCall: jest.fn(),
  getRealEstateCallTranscript: jest.fn(),
  getRealEstateCallRecording: jest.fn(),
  getRealEstateKnowledgeBase: jest.fn(),
  saveRealEstateKnowledgeBase: jest.fn(),
  listRealEstateKnowledgeBaseVersions: jest.fn(),
  applyRealEstateKnowledgeBaseVersion: jest.fn(),
  listRealEstateBulkIntents: jest.fn(),
  downloadRealEstateBulkTemplate: jest.fn(),
  previewRealEstateBulkFile: jest.fn(),
  startRealEstateBatch: jest.fn(),
  listRealEstateBatches: jest.fn(),
  getRealEstateBatch: jest.fn(),
  callRealEstateLeadAgain: jest.fn(),
  callRealEstateBatchAgain: jest.fn(),
}));

const AT = '2026-11-18T09:00:00Z';
const SAVED = { knowledge_base: 'Oakwood floors from 1.15 Cr.', version: 3, saved_at: AT, last_used: 'Old notes' };
const NOTHING_SAVED = { knowledge_base: null, version: null, saved_at: null, last_used: null };
const VERSIONS = [
  { version: 3, knowledge_base: 'Oakwood floors from 1.15 Cr.', saved_at: AT, saved_by: 'Asha Admin', current: true, restored_from: null },
  { version: 2, knowledge_base: null, saved_at: AT, saved_by: 'Asha Admin', current: false, restored_from: null },
  { version: 1, knowledge_base: 'Palm Springs villas', saved_at: AT, saved_by: null, current: false, restored_from: null },
];
const CALL = {
  id: 'r-1', lead_name: 'Asha Rao', phone_number: '+919812345670', has_knowledge_base: true, status: 'ended',
  outcome: 'answered', failure_code: null, requested_by: 2, dialed_at: AT, ended_at: AT, created_at: AT, updated_at: AT,
  has_transcript: true, has_recording: false, knowledge_base: 'Palm Springs villas from 1.2 Cr.',
  site_visit: { label: 'Saturday, 22 November at 11 AM', start: '2026-11-22T11:00:00+05:30', executive_name: 'Ravi' },
};

const INTENTS = [
  { code: 'PRICE_ENQUIRY', label: 'Price enquiry', effect: 'call' },
  { code: 'COMPLAINT', label: 'Complaint', effect: 'call' },
  { code: 'DO_NOT_CALL', label: 'Do not call', effect: 'skip' },
  { code: 'UNIDENTIFIED_INTENT', label: 'Unidentified intent', effect: 'general' },
];
const PREVIEW = {
  file_name: 'leads.xlsx', to_call: 2, skipped: 1, problems: 1, warnings: 1, free_slots: 5, limit: 10,
  calling_hours: { open: true, message: null, opens_at: null }, blocked: null, knowledge_base_version: 3,
  can_start: true,
  rows: [
    { row: 2, lead_name: 'Asha Rao', phone_number: '+919812345670', intent: 'PRICE_ENQUIRY', project: 'Palm Springs',
      state: 'call', code: null, message: null, warning: null },
    { row: 3, lead_name: 'Ravi', phone_number: '+919812345671', intent: null, project: 'Ocean Towers', state: 'call',
      code: null, message: null, warning: 'This project is not in the saved knowledge base' },
    { row: 4, lead_name: 'Meera', phone_number: '+919812345672', intent: 'DO_NOT_CALL', project: null,
      state: 'skipped', code: 'DO_NOT_CALL', message: 'Skipped: Do not call', warning: null },
    { row: 5, lead_name: 'Kabir', phone_number: '12', intent: null, project: null, state: 'problem',
      code: 'invalid_phone', message: 'Not a valid phone number', warning: null },
  ],
};
const BATCH_CALL = (id, name, extra = {}) => ({
  ...CALL, id, lead_name: name, phone_number: `+91981234${id.length}${name.length}`, batch_id: 'b-1', intent: null,
  project: null, site_visit: null, lead_facts: null, ...extra,
});
const BATCH = {
  id: 'b-1', file_name: 'leads.xlsx', created_at: AT, created_by: 2, lead_count: 2, running: 0, answered: 1,
  not_answered: 1,
  leads: [
    { state: 'answered', calls: 1, call: BATCH_CALL('c-1', 'Asha Rao', {
      intent: 'PRICE_ENQUIRY', project: 'Palm Springs', lead_facts: { intent: 'COMPLAINT', site_visit_requested: false } }) },
    { state: 'not_answered', calls: 2, call: BATCH_CALL('c-2', 'Ravi', { outcome: 'no_answer' }) },
  ],
};

beforeEach(() => {
  jest.clearAllMocks();
  api.listRealEstateBulkIntents.mockResolvedValue({ data: INTENTS });
  api.previewRealEstateBulkFile.mockResolvedValue({ data: PREVIEW });
  api.startRealEstateBatch.mockResolvedValue({ status: 201, data: BATCH });
  api.listRealEstateBatches.mockResolvedValue({ data: [BATCH] });
  api.getRealEstateBatch.mockResolvedValue({ data: BATCH });
  api.callRealEstateLeadAgain.mockResolvedValue({ status: 201, data: BATCH });
  api.callRealEstateBatchAgain.mockResolvedValue({ status: 201, data: BATCH });
  api.listAvailableAgents.mockResolvedValue({ data: [{ id: 'a-3', key: 'real_estate', name: 'Real Estate' }] });
  api.listRealEstateCalls.mockResolvedValue({ data: [CALL] });
  api.getRealEstateCall.mockResolvedValue({ data: CALL });
  api.startRealEstateCall.mockResolvedValue({ status: 201, data: { ...CALL, id: 'r-2', status: 'in_progress' } });
  api.getRealEstateCallTranscript.mockResolvedValue({ data: { call_id: 'r-1', transcript: 'AI: Hi Asha', summary: 'Wants a visit.' } });
  api.getRealEstateKnowledgeBase.mockResolvedValue({ data: SAVED });
  api.saveRealEstateKnowledgeBase.mockImplementation(async (text) => ({
    data: { knowledge_base: text, version: 4, saved_at: AT, last_used: 'Old notes' } }));
  api.listRealEstateKnowledgeBaseVersions.mockResolvedValue({ data: VERSIONS });
  api.applyRealEstateKnowledgeBaseVersion.mockResolvedValue({
    data: { knowledge_base: 'Palm Springs villas', version: 1, saved_at: AT, last_used: 'Old notes' } });
});

function open(role, path = '/real_estate_agent') {
  return renderWithAuth(
    <Routes>
      <Route path="/real_estate_agent/*" element={<RealEstateRoute />} />
      <Route path="/403" element={<p>Forbidden</p>} />
    </Routes>,
    { user: USERS[role], path },
  );
}

describe('Real Estate: who may open it', () => {
  test('a Tenant Admin lands on New call', async () => {
    open('tenant_admin');
    expect(await screen.findByLabelText(/Lead's name/)).toBeInTheDocument();
  });

  test('New call holds single and bulk calls in one tab, with a switch between them', async () => {
    const user = userEvent.setup();
    open('tenant_admin');
    await screen.findByLabelText(/Lead's name/);
    const tabs = within(screen.getByRole('navigation', { name: 'Real Estate' }));
    expect(tabs.queryByRole('link', { name: 'Bulk calls' })).not.toBeInTheDocument();
    const modes = within(screen.getByRole('navigation', { name: 'How to call' }));
    expect(modes.getByRole('link', { name: 'Single call' })).toHaveAttribute('aria-current', 'page');
    await user.click(modes.getByRole('link', { name: 'Bulk calls' }));
    expect(await screen.findByTestId('bulk-file')).toBeInTheDocument();
    expect(tabs.getByRole('link', { name: 'New call' })).toHaveAttribute('aria-current', 'page');
  });

  test('a rep reads the calls but has no New call', async () => {
    open('rep');
    expect(await screen.findByTestId('call-row-r-1')).toHaveTextContent('Asha Rao');
    expect(screen.queryByRole('link', { name: 'New call' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Knowledge base' })).toBeInTheDocument();
  });

  test('a Super Admin gets 403 and nothing is loaded', () => {
    open('super_admin');
    expect(screen.getByText('Forbidden')).toBeInTheDocument();
    expect(api.listAvailableAgents).not.toHaveBeenCalled();
  });

  test('an organisation without the agent is told so', async () => {
    api.listAvailableAgents.mockResolvedValue({ data: [] });
    open('tenant_admin');
    expect(await screen.findByText('Real Estate is not available to your organisation')).toBeInTheDocument();
    expect(api.listRealEstateCalls).not.toHaveBeenCalled();
  });
});

describe('Real Estate: placing a call', () => {
  test('name and phone are sent with one key, and the call page opens', async () => {
    const user = userEvent.setup();
    open('manager');
    await user.type(await screen.findByLabelText(/Lead's name/), 'Asha Rao');
    await user.type(screen.getByLabelText(/Phone number/), '9812345670');
    await user.click(screen.getByRole('button', { name: /Call now/ }));
    await waitFor(() => expect(api.startRealEstateCall).toHaveBeenCalledTimes(1));
    const body = api.startRealEstateCall.mock.calls[0][0];
    expect(body).toMatchObject({ lead_name: 'Asha Rao', phone_number: '9812345670' });
    expect(body).not.toHaveProperty('knowledge_base'); // the backend uses the saved one
    expect(body.idempotency_key).toBeTruthy();
    expect(await screen.findByRole('heading', { name: 'Asha Rao' })).toBeInTheDocument();
  });

  test('the form says which saved knowledge base the call will use', async () => {
    open('tenant_admin');
    expect(await screen.findByTestId('saved-knowledge-base')).toHaveTextContent('saved knowledge base (version 3)');
    expect(screen.queryByLabelText(/Knowledge base/)).not.toBeInTheDocument();
  });

  test('without a saved knowledge base the form says the standard script is used', async () => {
    api.getRealEstateKnowledgeBase.mockResolvedValue({ data: NOTHING_SAVED });
    open('tenant_admin');
    expect(await screen.findByTestId('saved-knowledge-base')).toHaveTextContent('standard script');
    expect(screen.getByRole('link', { name: 'Add one' })).toHaveAttribute('href', '/real_estate_agent/knowledge-base');
  });

  test("a refusal shows the backend's message and what to do", async () => {
    api.startRealEstateCall.mockRejectedValue({ response: { status: 409, data: { detail: {
      code: 'call_in_progress', message: 'A call to this number is already in progress' } } } });
    const user = userEvent.setup();
    open('tenant_admin');
    await user.type(await screen.findByLabelText(/Lead's name/), 'Ravi');
    await user.type(screen.getByLabelText(/Phone number/), '+919800000000');
    await user.click(screen.getByRole('button', { name: /Call now/ }));
    expect(await screen.findByText('A call to this number is already in progress')).toBeInTheDocument();
  });

  test('the form is checked before sending', () => {
    expect(formProblem({ lead_name: '', phone_number: '1' })).toMatch(/name/);
    expect(formProblem({ lead_name: 'A', phone_number: ' ' })).toMatch(/phone/);
    expect(formProblem({ lead_name: 'A', phone_number: '1' })).toBeNull();
    expect(knowledgeBaseProblem('x'.repeat(20001))).toMatch(/at most/);
    expect(knowledgeBaseProblem('x'.repeat(20000))).toBeNull();
    expect(callRefusal({ response: { data: { detail: [{ msg: 'x' }] } } }).message).toMatch(/Check/);
  });

  test('an organisation-wide rule refusal says what to do', () => {
    const refused = callRefusal({ response: { status: 409, data: { detail: {
      code: 'do_not_call', message: 'This number is on your do-not-call list' } } } });
    expect(refused.message).toBe('This number is on your do-not-call list');
    expect(refused.hint).toMatch(/do-not-call list/);
  });
});

describe('Real Estate: a call page', () => {
  test('shows the knowledge base and the transcript on request, and no site visit panel', async () => {
    const user = userEvent.setup();
    open('rep', '/real_estate_agent/calls/r-1');
    expect(await screen.findByText('Palm Springs villas from 1.2 Cr.')).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Site visit' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Call again/ })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Show transcript' }));
    expect(await screen.findByText('AI: Hi Asha')).toBeInTheDocument();
  });

  test('what the lead said is shown', async () => {
    api.getRealEstateCall.mockResolvedValue({ data: { ...CALL, site_visit: null, lead_facts: {
      site_visit_requested: true, site_visit_time: 'tomorrow at 5 PM', purpose: 'investment',
      property_type: 'commercial space', budget: null, callback_time: null } } });
    open('rep', '/real_estate_agent/calls/r-1');
    expect(await screen.findByText('commercial space')).toBeInTheDocument();
    expect(screen.queryByText(/Requested:/)).not.toBeInTheDocument();
  });

  test('Call again opens New call with the same name and number', async () => {
    const user = userEvent.setup();
    open('tenant_admin', '/real_estate_agent/calls/r-1');
    await user.click(await screen.findByRole('button', { name: /Call again/ }));
    expect(await screen.findByLabelText(/Lead's name/)).toHaveValue('Asha Rao');
    expect(screen.getByLabelText(/Phone number/)).toHaveValue('+919812345670');
    expect(await screen.findByTestId('saved-knowledge-base')).toHaveTextContent('version 3');
  });
});

describe('Real Estate: the knowledge base tab', () => {
  const PATH = '/real_estate_agent/knowledge-base';

  test('an admin edits and saves it', async () => {
    const user = userEvent.setup();
    open('tenant_admin', PATH);
    const box = await screen.findByLabelText(/Knowledge base/);
    expect(box).toHaveValue('Oakwood floors from 1.15 Cr.');
    expect(screen.getByTestId('knowledge-base-status')).toHaveTextContent('Version 3');
    expect(screen.getByRole('button', { name: /Save/ })).toBeDisabled(); // nothing changed yet
    await user.type(box, ' Clubhouse.');
    await user.click(screen.getByRole('button', { name: /Save/ }));
    await waitFor(() => expect(api.saveRealEstateKnowledgeBase)
      .toHaveBeenCalledWith('Oakwood floors from 1.15 Cr. Clubhouse.'));
  });

  test('clearing it saves none', async () => {
    const user = userEvent.setup();
    open('tenant_admin', PATH);
    await user.click(await screen.findByRole('button', { name: /Clear/ }));
    await user.click(screen.getByRole('button', { name: /Save/ }));
    await waitFor(() => expect(api.saveRealEstateKnowledgeBase).toHaveBeenCalledWith(null));
  });

  test("with nothing saved, the latest call's knowledge base is filled in to start from", async () => {
    api.getRealEstateKnowledgeBase.mockResolvedValue({ data: { ...NOTHING_SAVED, last_used: 'Palm Springs villas' } });
    const user = userEvent.setup();
    open('manager', PATH);
    expect(await screen.findByLabelText(/Knowledge base/)).toHaveValue('Palm Springs villas');
    expect(screen.getByTestId('knowledge-base-from-last-call')).toBeInTheDocument();
    expect(api.saveRealEstateKnowledgeBase).not.toHaveBeenCalled(); // nothing is saved until Save
    await user.click(screen.getByRole('button', { name: /Save/ }));
    await waitFor(() => expect(api.saveRealEstateKnowledgeBase).toHaveBeenCalledWith('Palm Springs villas'));
  });

  test('a rep reads it and cannot change it', async () => {
    open('rep', PATH);
    expect(await screen.findByText('Oakwood floors from 1.15 Cr.')).toBeInTheDocument();
    expect(screen.queryByLabelText(/Knowledge base/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Save/ })).not.toBeInTheDocument();
  });

  test('every version is listed, newest first, with the one in use marked', async () => {
    const user = userEvent.setup();
    open('tenant_admin', PATH);
    const newest = await screen.findByTestId('knowledge-base-version-3');
    expect(newest).toHaveTextContent('Version 3');
    expect(newest).toHaveTextContent('by Asha Admin');
    expect(newest).toHaveTextContent('In use');
    expect(screen.getByTestId('knowledge-base-version-2')).toHaveTextContent('empty');
    expect(screen.queryByText('Palm Springs villas')).not.toBeInTheDocument(); // closed until opened
    await user.click(screen.getByRole('button', { name: /Version 1/ }));
    expect(screen.getByText('Palm Springs villas')).toBeInTheDocument();
  });

  test('an earlier version can be put back in use, and the editor shows it', async () => {
    const user = userEvent.setup();
    open('tenant_admin', PATH);
    const first = await screen.findByTestId('knowledge-base-version-1');
    await user.click(within(first).getByRole('button', { name: 'Use this version' }));
    await waitFor(() => expect(api.applyRealEstateKnowledgeBaseVersion).toHaveBeenCalledWith(1));
    await waitFor(() => expect(screen.getByLabelText(/Knowledge base/)).toHaveValue('Palm Springs villas'));
    expect(within(screen.getByTestId('knowledge-base-version-3')).queryByRole('button', { name: 'Use this version' }))
      .not.toBeInTheDocument(); // the one in use has no button
  });

  test('a rep sees the versions but cannot switch them', async () => {
    open('rep', PATH);
    expect(await screen.findByTestId('knowledge-base-version-1')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Use this version' })).not.toBeInTheDocument();
  });

  test('one that is too long cannot be saved', async () => {
    api.getRealEstateKnowledgeBase.mockResolvedValue({ data: { ...SAVED, knowledge_base: 'x'.repeat(20001) } });
    open('tenant_admin', PATH);
    await screen.findByLabelText(/Knowledge base/);
    expect(screen.getByRole('button', { name: /Save/ })).toBeDisabled();
  });
});


describe('Real Estate: bulk calls', () => {
  const BULK = '/real_estate_agent/bulk';
  const FILE = () => new File(['name,phone'], 'leads.xlsx', {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });

  test('a file is checked, then only the leads to call are sent with one key', async () => {
    const user = userEvent.setup();
    open('manager', BULK);
    await user.upload(await screen.findByTestId('bulk-file'), FILE());
    expect(await screen.findByTestId('bulk-summary')).toHaveTextContent('2 to call · 1 skipped · 1 cannot be called');
    expect(screen.getByTestId('bulk-slots')).toHaveTextContent('Free call slots now: 5 of 10.');
    expect(within(screen.getByTestId('preview-row-2')).getByText('Price enquiry')).toBeInTheDocument();
    expect(within(screen.getByTestId('preview-row-3')).getByText('General call')).toBeInTheDocument();
    expect(screen.getByTestId('preview-row-3')).toHaveTextContent('not in the saved knowledge base');
    expect(screen.getByTestId('preview-row-5')).toHaveTextContent('Not a valid phone number');
    expect(api.startRealEstateBatch).not.toHaveBeenCalled(); // nothing is called before the button
    await user.click(screen.getByRole('button', { name: /Call 2 leads/ }));
    await waitFor(() => expect(api.startRealEstateBatch).toHaveBeenCalledTimes(1));
    const body = api.startRealEstateBatch.mock.calls[0][0];
    expect(body.rows.map((row) => row.lead_name)).toEqual(['Asha Rao', 'Ravi']);
    expect(body).toMatchObject({ file_name: 'leads.xlsx' });
    expect(body.idempotency_key).toBeTruthy();
    expect(await screen.findByTestId('batch-counts')).toHaveTextContent('2 leads');
  });

  test('outside calling hours the leads cannot be called', async () => {
    const user = userEvent.setup();
    api.previewRealEstateBulkFile.mockResolvedValue({ data: { ...PREVIEW, can_start: false,
      calling_hours: { open: false, message: 'Outside your calling hours. Calls can be placed from 9 AM.', opens_at: AT } } });
    open('tenant_admin', BULK);
    await user.upload(await screen.findByTestId('bulk-file'), FILE());
    expect(await screen.findByTestId('bulk-blocker')).toHaveTextContent('Outside your calling hours');
    expect(screen.getByRole('button', { name: /Call 2 leads/ })).toBeDisabled();
  });

  test('more leads than free call slots are not called', async () => {
    const user = userEvent.setup();
    api.previewRealEstateBulkFile.mockResolvedValue({ data: { ...PREVIEW, free_slots: 1, can_start: false } });
    open('tenant_admin', BULK);
    await user.upload(await screen.findByTestId('bulk-file'), FILE());
    expect(await screen.findByTestId('bulk-blocker')).toHaveTextContent('Only 1 call can start now');
  });

  test('a refused start lists the leads that can no longer be called', async () => {
    const user = userEvent.setup();
    api.startRealEstateBatch.mockRejectedValue({ response: { status: 422, data: { detail: {
      code: 'rows_not_callable', message: 'Some leads can no longer be called.',
      rows: [{ row: 3, code: 'do_not_call', message: 'This number is on your do-not-call list' }] } } } });
    open('tenant_admin', BULK);
    await user.upload(await screen.findByTestId('bulk-file'), FILE());
    await user.click(await screen.findByRole('button', { name: /Call 2 leads/ }));
    expect(await screen.findByText('Row 3: This number is on your do-not-call list')).toBeInTheDocument();
  });

  test('a rep sees the uploads but cannot upload', async () => {
    open('rep', BULK);
    expect(await screen.findByTestId('batch-row-b-1')).toHaveTextContent('leads.xlsx');
    expect(screen.queryByTestId('bulk-file')).not.toBeInTheDocument();
  });

  test('a batch page calls again by hand only the leads not answered', async () => {
    const user = userEvent.setup();
    open('manager', `${BULK}/b-1`);
    const asha = await screen.findByTestId('batch-lead-c-1');
    expect(asha).toHaveTextContent('Price enquiry');
    expect(asha).toHaveTextContent('Palm Springs');
    expect(asha).toHaveTextContent('Complaint'); // what the lead turned out to want
    expect(within(asha).queryByRole('button', { name: /Call again/ })).not.toBeInTheDocument();
    const ravi = screen.getByTestId('batch-lead-c-2');
    expect(ravi).toHaveTextContent('2 calls');
    await user.click(within(ravi).getByRole('button', { name: /Call again/ }));
    await waitFor(() => expect(api.callRealEstateLeadAgain).toHaveBeenCalledTimes(1));
    expect(api.callRealEstateLeadAgain.mock.calls[0][0]).toBe('c-2');
    await user.click(screen.getByRole('button', { name: /Call again: all not answered \(1\)/ }));
    await waitFor(() => expect(api.callRealEstateBatchAgain).toHaveBeenCalledTimes(1));
    expect(api.callRealEstateBatchAgain.mock.calls[0][0]).toBe('b-1');
  });

  test('a rep cannot call a batch lead again', async () => {
    open('rep', `${BULK}/b-1`);
    await screen.findByTestId('batch-lead-c-2');
    expect(screen.queryByRole('button', { name: /Call again/ })).not.toBeInTheDocument();
  });
});


describe('Real Estate: lead score', () => {
  const SCORE = (score, temperature, reasons = []) => ({ score, temperature, version: 'real-estate-v1', reasons });

  test('the calls list shows each call\'s score, and a dash before it is scored', async () => {
    api.listRealEstateCalls.mockResolvedValue({ data: [
      { ...CALL, lead_score: SCORE(85, 'HOT') },
      { ...CALL, id: 'r-2', status: 'in_progress', outcome: null, site_visit: null, lead_score: null },
    ] });
    open('rep', '/real_estate_agent/calls');
    const scored = await screen.findByTestId('call-row-r-1');
    expect(within(scored).getByTestId('temperature-chip')).toHaveTextContent('HOT');
    expect(within(scored).getByTestId('lead-score')).toHaveTextContent('85');
    expect(within(screen.getByTestId('call-row-r-2')).queryByTestId('lead-score')).not.toBeInTheDocument();
  });

  test('the call page shows why the call scored what it did', async () => {
    api.getRealEstateCall.mockResolvedValue({ data: { ...CALL, lead_score: SCORE(50, 'WARM', [
      { label: 'Asked for a site visit', points: 30 }, { label: 'Talked for 2 minutes or more', points: 10 },
      { label: 'Said the purpose', points: 10 }]) } });
    open('rep', '/real_estate_agent/calls/r-1');
    const panel = await screen.findByRole('region', { name: 'Lead score' });
    expect(within(panel).getByTestId('temperature-chip')).toHaveTextContent('WARM');
    const reasons = within(within(panel).getByRole('list', { name: 'Why this score' })).getAllByRole('listitem');
    expect(reasons.map((item) => item.textContent)).toEqual([
      'Asked for a site visit+30', 'Talked for 2 minutes or more+10', 'Said the purpose+10']);
  });

  test('no score panel before the call is scored', async () => {
    open('rep', '/real_estate_agent/calls/r-1');
    await screen.findByText('Asha Rao');
    expect(screen.queryByRole('region', { name: 'Lead score' })).not.toBeInTheDocument();
  });

  test('an upload\'s leads can be filtered by temperature and put highest score first', async () => {
    const user = userEvent.setup();
    const lead = (id, name, score) => ({ state: 'answered', calls: 1, call: BATCH_CALL(id, name, { lead_score: score }) });
    api.getRealEstateBatch.mockResolvedValue({ data: { ...BATCH, lead_count: 3, leads: [
      lead('c-1', 'Asha Rao', SCORE(45, 'WARM')), lead('c-2', 'Ravi', null), lead('c-3', 'Meera', SCORE(90, 'HOT'))] } });
    open('rep', '/real_estate_agent/bulk/b-1');
    await screen.findByTestId('batch-lead-c-1');
    const order = () => screen.getAllByTestId(/^batch-lead-/).map((row) => row.dataset.testid);
    expect(order()).toEqual(['batch-lead-c-1', 'batch-lead-c-2', 'batch-lead-c-3']);
    await user.selectOptions(screen.getByLabelText('Order'), 'score');
    expect(order()).toEqual(['batch-lead-c-3', 'batch-lead-c-1', 'batch-lead-c-2']);
    await user.selectOptions(screen.getByLabelText('Lead score'), 'HOT');
    expect(order()).toEqual(['batch-lead-c-3']);
    await user.selectOptions(screen.getByLabelText('Lead score'), 'not_scored');
    expect(order()).toEqual(['batch-lead-c-2']);
  });
});


// Step 1 of the campaign builder: one server page at a time, a selection that survives paging, "all matching".
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { toast } from 'sonner';
import CampaignBuilderPage from '@/pages/campaignBuilder/CampaignBuilderPage';
import * as api from '@/lib/api';
import { USERS, renderWithAuth } from '@/test/renderWithAuth';
import {
  allMatching, emptySelection, pageList, readyCount, selectedCount, selectionBody, toggleRow, togglePage,
} from '@/lib/campaignSelection';

jest.mock('@/lib/api', () => ({
  getProspectsPage: jest.fn(), getProspectSources: jest.fn(), getAssistants: jest.fn(), getCatalogItems: jest.fn(),
  checkCampaignSchedule: jest.fn(), previewCampaignOffer: jest.fn(), previewCampaign: jest.fn(), createVoiceCampaign: jest.fn(),
  getAgentInstance: jest.fn(), getAgentInstanceVersion: jest.fn(), getTimezones: jest.fn(), importProspects: jest.fn(),
  previewProspectImport: jest.fn(),
}));
jest.mock('sonner', () => ({ toast: { success: jest.fn(), error: jest.fn(), info: jest.fn() } }));

const TOTAL = 60;
const row = (n) => ({ prospect_id: `p-${n}`, full_name: `Lead ${n}`, phone: n % 10 === 0 ? null : `+9198000000${String(n).padStart(2, '0')}`, source: 'Website' });

/** The server: TOTAL prospects (every tenth without a phone), paged; `matching` overrides the total for a filter. */
function serve({ matching } = {}) {
  api.getProspectsPage.mockImplementation((params) => {
    const size = params.page_size;
    const start = (params.page - 1) * size;
    const total = params.search ? (matching ?? 3) : TOTAL;
    const rows = Array.from({ length: Math.max(0, Math.min(size, total - start)) }, (_, i) => row(start + i + 1));
    return Promise.resolve({ data: { prospects: rows, total, ready_to_call: total - Math.floor(total / 10) } });
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  serve();
  api.getProspectSources.mockResolvedValue({ data: { sources: [{ value: 'website', label: 'Website', count: TOTAL }] } });
  api.getAssistants.mockResolvedValue({ data: [] });
  api.getCatalogItems.mockResolvedValue({ data: { items: [] } });
});

const open = async () => {
  renderWithAuth(<CampaignBuilderPage />, { user: USERS.manager });
  await screen.findByRole('checkbox', { name: 'Select Lead 1' });
  return userEvent.setup();
};
const summary = () => screen.getByTestId('selection-summary');
const continueButton = () => screen.getByRole('button', { name: /Continue to configure/ });

describe('the list', () => {
  test('one page is fetched; the box has a fixed height whatever the count', async () => {
    await open();
    expect(api.getProspectsPage).toHaveBeenCalledTimes(1);
    expect(api.getProspectsPage).toHaveBeenCalledWith(expect.objectContaining({ page: 1, page_size: 25, leads_only: true }));
    expect(screen.getByTestId('prospect-scroll').className).toContain('h-[min(460px,55vh)]');
    expect(screen.getByTestId('page-range')).toHaveTextContent('1–25 of 60');
    expect(within(screen.getByRole('navigation', { name: 'Pages' })).getByRole('button', { name: '3' })).toBeInTheDocument();
  });

  test('Continue is disabled with nothing selected', async () => {
    await open();
    expect(continueButton()).toBeDisabled();
  });
});

describe('selection', () => {
  test('the header checkbox selects this page only, and the selection is kept across pages', async () => {
    const user = await open();
    await user.click(screen.getByRole('checkbox', { name: 'Select all on this page' }));
    expect(summary()).toHaveTextContent('25 selected · 23 ready to call');  // p-10 and p-20 have no phone
    await user.click(screen.getByRole('button', { name: 'Next page' }));
    await screen.findByRole('checkbox', { name: 'Select Lead 26' });
    expect(screen.getByRole('checkbox', { name: 'Select Lead 26' })).not.toBeChecked();
    await user.click(screen.getByRole('checkbox', { name: 'Select Lead 26' }));
    await user.click(screen.getByRole('button', { name: 'Previous page' }));
    expect(await screen.findByRole('checkbox', { name: 'Select Lead 1' })).toBeChecked();
    expect(summary()).toHaveTextContent('26 selected');
    expect(continueButton()).toBeEnabled();
  });

  test('"Select all matching" then unticking one: the server\'s counts less the exclusion', async () => {
    const user = await open();
    await user.click(screen.getByRole('checkbox', { name: 'Select all on this page' }));
    await user.click(within(screen.getByTestId('page-selected-bar')).getByRole('button', { name: 'Select all 60 matching prospects' }));
    expect(screen.getByTestId('all-matching-bar')).toHaveTextContent('All 60 matching prospects are selected.');
    await user.click(screen.getByRole('checkbox', { name: 'Select Lead 2' }));
    expect(summary()).toHaveTextContent('59 selected · 53 ready to call');  // 54 ready, Lead 2 excluded
    expect(screen.getByTestId('all-matching-bar')).toHaveTextContent('All 59 matching prospects are selected.');
  });

  test('changing a filter clears an "all matching" selection and says so', async () => {
    const user = await open();
    await user.click(screen.getByRole('checkbox', { name: 'Select all on this page' }));
    await user.click(screen.getByRole('button', { name: 'Select all 60 matching prospects' }));
    await user.type(screen.getByRole('searchbox', { name: 'Search prospects' }), 'lead');
    await waitFor(() => expect(toast.info).toHaveBeenCalledWith('Selection cleared because the filters changed.'), { timeout: 2000 });
    expect(summary()).toHaveTextContent('0 selected');
    await waitFor(() => expect(api.getProspectsPage).toHaveBeenLastCalledWith(expect.objectContaining({ page: 1, search: 'lead' })));
  });

  test('over 5,000 matching: the bar offers the first 5,000; Continue is disabled until then', async () => {
    serve({ matching: 7000 });
    api.getProspectsPage.mockImplementation((params) => {
      const rows = Array.from({ length: params.page_size }, (_, i) => row((params.page - 1) * params.page_size + i + 1));
      return Promise.resolve({ data: { prospects: rows, total: 7000, ready_to_call: 6500 } });
    });
    const user = await open();
    await user.click(screen.getByRole('checkbox', { name: 'Select all on this page' }));
    await user.click(screen.getByRole('button', { name: 'Select all 7,000 matching prospects' }));
    const bar = screen.getByTestId('all-matching-bar');
    expect(bar).toHaveTextContent('7,000 match. A campaign holds up to 5,000. Narrow the filters, or select the first 5,000.');
    expect(continueButton()).toBeDisabled();
    expect(screen.getByTestId('over-limit')).toHaveTextContent('Up to 5,000 per campaign');
    await user.click(within(bar).getByRole('button', { name: 'Select the first 5,000' }));
    expect(summary()).toHaveTextContent('5,000 selected');
    expect(continueButton()).toBeEnabled();
  });

  test('Upload CSV while "all matching" is selected asks before replacing it', async () => {
    const user = await open();
    await user.click(screen.getByRole('checkbox', { name: 'Select all on this page' }));
    await user.click(screen.getByRole('button', { name: 'Select all 60 matching prospects' }));
    await user.click(screen.getByRole('button', { name: /Upload CSV/ }));
    expect(await screen.findByText('Uploading replaces your current selection (60 prospects) with the imported ones.')).toBeInTheDocument();
  });
});

describe('the selection model (lib/campaignSelection)', () => {
  const rows = new Map([['a', { id: 'a', phone: '1' }], ['b', { id: 'b', phone: null }], ['c', { id: 'c', phone: '2' }]]);

  test('explicit ids: page toggle, counts and body', () => {
    let s = togglePage(emptySelection(), ['a', 'b']);
    expect(selectedCount(s)).toBe(2);
    expect(readyCount(s, rows)).toBe(1);
    s = togglePage(s, ['a', 'b']);
    expect(selectedCount(s)).toBe(0);
    expect(selectionBody(toggleRow(s, 'c'))).toEqual({ prospect_ids: ['c'] });
  });

  test('all matching: exclusions, the server ready count less the excluded ready, and the first N', () => {
    let s = allMatching({ search: 'x', sources: ['website'], lastContacted: 'never' }, 100, 90);
    s = toggleRow(toggleRow(s, 'a'), 'b');
    expect(selectedCount(s)).toBe(98);
    expect(readyCount(s, rows)).toBe(89);  // 'a' had a phone
    expect(selectionBody(s)).toEqual({
      prospect_filters: { search: 'x', sources: ['website'], last_contacted: 'never', leads_only: true },
      exclude_ids: ['a', 'b'] });
    const first = { ...allMatching({}, 7000, 6500), first: 5000 };
    expect(selectedCount(first)).toBe(5000);
    expect(readyCount(first, rows)).toBeNull();
    expect(selectionBody(first).prospect_filters).toEqual({ leads_only: true, first: 5000 });
  });

  test('page numbers keep the first and last with gaps', () => {
    expect(pageList(1, 5)).toEqual([1, 2, 3, 4, 5]);
    expect(pageList(10, 40)).toEqual([1, '…', 9, 10, 11, '…', 40]);
  });
});

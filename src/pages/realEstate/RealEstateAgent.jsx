import { useCallback, useEffect, useState } from 'react';
import { Link, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { FileSpreadsheet, House, Phone } from 'lucide-react';
import RequirePermission from '@/components/auth/RequirePermission';
import { EmptyState, SkeletonRows } from '@/components/ops/States';
import { RealEstateError } from '@/components/realEstate/RealEstateBits';
import { listAvailableAgents } from '@/lib/api';
import { useAuth } from '@/lib/AuthContext';
import { PERMISSIONS } from '@/lib/rbac';
import {
  BULK_PATH, CALLS_PATH, KNOWLEDGE_BASE_PATH, NEW_CALL_PATH, NOT_AVAILABLE, REAL_ESTATE_AGENT_KEY, REAL_ESTATE_PATH,
} from '@/lib/realEstate';
import BatchPage from './BatchPage';
import BulkCallsTab from './BulkCallsTab';
import CallPage from './CallPage';
import CallsTab from './CallsTab';
import KnowledgeBaseTab from './KnowledgeBaseTab';
import NewCallTab from './NewCallTab';

/** Whether the organisation may use Real Estate now; `available` is null while asking. Every route checks too. */
function useRealEstateAvailable() {
  const [state, setState] = useState({ available: null, error: null });
  const check = useCallback(async () => {
    setState({ available: null, error: null });
    try {
      const { data } = await listAvailableAgents();
      setState({ available: (data || []).some((agent) => agent.key === REAL_ESTATE_AGENT_KEY), error: null });
    } catch (error) {
      setState({ available: null, error });
    }
  }, []);
  useEffect(() => { check(); }, [check]);
  return { ...state, retry: check };
}

/**
 * New call's two ways to call, as a switch at the top of the tab: one lead (name and number) or many (a file).
 * Each is still its own address (/new and /bulk), so links and the back link from an upload keep working.
 */
function CallModeSwitch({ pathname }) {
  const modes = [
    { path: NEW_CALL_PATH, label: 'Single call', icon: Phone },
    { path: BULK_PATH, label: 'Bulk calls', icon: FileSpreadsheet },
  ];
  return (
    <nav aria-label="How to call" className="inline-flex w-fit rounded-lg border border-border bg-background p-0.5">
      {modes.map(({ path, label, icon: Icon }) => {
        const active = pathname.startsWith(path);
        return (
          <Link key={path} to={path} aria-current={active ? 'page' : undefined}
            className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-md px-3 py-1.5 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--ops-accent)] ${
              active ? 'bg-[color:var(--ops-accent)] text-white shadow-sm' : 'text-muted-foreground hover:text-foreground'}`}>
            <Icon className="h-4 w-4" aria-hidden="true" />{label}
          </Link>
        );
      })}
    </nav>
  );
}

/**
 * The Real Estate agent's screen: "New call" for those who may place calls, with a switch between a single call (name
 * and phone number) and bulk calls (a file of leads called at once); others get "Bulk calls" to read earlier uploads; "Calls" and "Knowledge base" (the
 * organisation's saved one, editable by those who may place calls) for everyone, one page per call
 * (/real_estate_agent/calls/<id>) and one per upload (/real_estate_agent/bulk/<id>).
 */
export default function RealEstateAgentPage() {
  const { available, error, retry } = useRealEstateAvailable();
  const { can } = useAuth();
  const { pathname } = useLocation();
  const canCall = can(PERMISSIONS.REAL_ESTATE_CALL);
  // Those who may call get one "New call" tab holding both single and bulk calls (a switch inside picks one);
  // everyone else keeps a "Bulk calls" tab to read earlier uploads.
  const tabs = [
    canCall ? { path: NEW_CALL_PATH, label: 'New call', also: [BULK_PATH] } : { path: BULK_PATH, label: 'Bulk calls' },
    { path: CALLS_PATH, label: 'Calls' },
    { path: KNOWLEDGE_BASE_PATH, label: 'Knowledge base' },
  ];

  return (
    <div className="ops mx-auto max-w-7xl space-y-5 px-4 py-4 sm:px-6 sm:py-6" data-testid="real-estate-page">
      <header>
        <h1 className="font-display text-2xl font-semibold flex items-center gap-2">
          <House className="h-6 w-6 text-primary" /> Real Estate
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Call a property lead. The agent talks from your knowledge base and books site visits on your calendar.
        </p>
      </header>

      {error ? <RealEstateError error={error} onRetry={retry} />
        : available === null ? <SkeletonRows rows={3} label="Loading Real Estate" />
        : !available ? (
          <EmptyState title={NOT_AVAILABLE} body="Ask your platform administrator to enable Real Estate for your organisation." />
        ) : (
          <>
            <nav aria-label="Real Estate">
              <ul className="flex gap-1 overflow-x-auto border-b border-border">
                {tabs.map((tab) => {
                  const active = [tab.path, ...(tab.also || [])].some((path) => pathname.startsWith(path));
                  return (
                    <li key={tab.path}>
                      <Link to={tab.path} aria-current={active ? 'page' : undefined}
                        className={`-mb-px inline-flex whitespace-nowrap border-b-2 px-3 py-2.5 text-sm font-semibold ${active ? 'border-[var(--ops-accent)] text-[color:var(--ops-accent-ink)]' : 'border-transparent text-muted-foreground hover:text-foreground'}`}>
                        {tab.label}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </nav>
            {/* The switch shows on the two call forms, not on an upload's own page. */}
            {canCall && [NEW_CALL_PATH, BULK_PATH].includes(pathname.replace(/\/+$/, '')) && (
              <CallModeSwitch pathname={pathname} />
            )}
            <Routes>
              {canCall && <Route path="new" element={<NewCallTab />} />}
              <Route path="calls" element={<CallsTab />} />
              <Route path="calls/:callId" element={<CallPage />} />
              <Route path="bulk" element={<BulkCallsTab />} />
              <Route path="bulk/:batchId" element={<BatchPage />} />
              <Route path="knowledge-base" element={<KnowledgeBaseTab />} />
              <Route path="*" element={<Navigate to={canCall ? NEW_CALL_PATH : CALLS_PATH} replace />} />
            </Routes>
          </>
        )}
    </div>
  );
}

/** The route element: tenant users with real_estate.view (a Super Admin has none and gets /403). */
export function RealEstateRoute() {
  return <RequirePermission perm={PERMISSIONS.REAL_ESTATE_VIEW}><RealEstateAgentPage /></RequirePermission>;
}

export { REAL_ESTATE_PATH };

// An agent's own workspace (NEW MODE): /agents/<slug>/<tab>[/<rest>]. Its sidebar has the agent switcher and the
// agent's tabs; its top bar the breadcrumb and a search. Every tab is an existing page, given the agent type where the
// page can filter by it (Overview numbers, call logs, meetings). Configuration is the full-screen editor, whose back
// link returns here.

import { useEffect, useState } from 'react';
import { Link, Navigate, Route, Routes, useLocation, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, ArrowLeftRight, Search } from 'lucide-react';
import { useAuth } from '@/lib/AuthContext';
import { getAgentInstanceVersion, getVoiceCampaigns, listAgentInstances } from '@/lib/api';
import { agentTypeLabel, canonicalAgentType } from '@/lib/agents';
import { INSTANCE_STATE_LABELS, INSTANCE_STATES, activeSummary, instanceState, languageNames } from '@/lib/agentInstances';
import { CAMPAIGN_FEATURES, PERMISSIONS, agentInstancesAvailable } from '@/lib/rbac';
import { slugForType, tabsFor, typeForRawKey, typeForSlug, workspacePath } from '@/lib/agentWorkspace';
import { keepQuery } from '@/components/auth/ModeRoutes';
import FeatureRoute from '@/components/auth/FeatureRoute';
import ProtectedRoute from '@/components/auth/ProtectedRoute';
import RequirePermission from '@/components/auth/RequirePermission';
import { Pill } from '@/components/setup/SetupUi';
import NotificationBell from '@/components/ops/NotificationBell';
import VoiceCampaigns from '@/components/voice/VoiceCampaigns';
import VoiceCampaignDetail from '@/components/voice/VoiceCampaignDetail';
import CallLogsList from '@/components/voice/CallLogsList';
import CampaignBuilderPage from '@/pages/campaignBuilder/CampaignBuilderPage';
import ProspectsHub from '@/pages/ProspectsHub';
import LeadsPage from '@/pages/Leads';
import CallersPage from './CallersPage';
import SingleCallPage from '@/pages/SingleCallPage';
import MeetingsPage from '@/pages/Meetings';
import InboxPage from '@/pages/Inbox';
import OperationsPage, { OPERATIONS_TABS } from '@/pages/Operations';
import CatalogPage from '@/pages/Catalog';
import { AgentConfigScreen } from '@/pages/agentConfig/AgentConfigPage';
import AgentOverview from './AgentOverview';
import { useWorkspaceTypes } from './workspaceAgents';
import { loadUpcomingMeetings } from './upcomingMeetings';

const STATE_TONES = { not_set_up: 'warn', draft: 'warn', active: 'good', not_in_plan: 'neutral' };

/**
 * /agents/:agentSlug/* in NEW MODE (App.js renders the app shell instead in LEGACY MODE). An old raw key
 * (/agents/sdr_outbound, the old configuration page) goes to that agent's Configuration tab; no tab goes to Overview.
 */
export function AgentWorkspaceRoute() {
  const { agentSlug, '*': splat = '' } = useParams();
  const location = useLocation();
  const raw = typeForRawKey(agentSlug);
  if (raw) return <Navigate to={keepQuery(workspacePath(raw, 'configuration'), location)} replace />;
  const type = typeForSlug(agentSlug);
  if (!type) return <Navigate to="/agents" replace />;
  const [tab, ...rest] = splat.split('/').filter(Boolean);
  if (!tab) return <Navigate to={keepQuery(workspacePath(type, 'overview'), location)} replace />;
  // Keyed by agent: switching agents starts every tab afresh (no state carried from the other agent).
  return <AgentWorkspace key={type} agentType={type} tabId={tab} rest={rest.join('/')} />;
}

/** The agent's configuration state for the header: { state, line } (line: persona · languages · version). */
function useAgentHeader(agentType, user) {
  const [header, setHeader] = useState({ state: null, line: null });
  const configurable = agentInstancesAvailable(user);
  useEffect(() => {
    if (!configurable) return undefined;
    let cancelled = false;
    (async () => {
      try {
        const rows = (await listAgentInstances()).data || [];
        const instance = rows.find((row) => canonicalAgentType(row.agent_type) === agentType) || null;
        const state = instanceState(instance);
        let line = null;
        if (state === INSTANCE_STATES.ACTIVE) {
          const payload = (await getAgentInstanceVersion(agentType, instance.published_version)).data?.payload;
          const summary = activeSummary(instance, payload);
          line = [summary.persona, languageNames(summary.languages), `v${summary.version}`].filter(Boolean).join(' · ');
        }
        if (!cancelled) setHeader({ state, line });
      } catch {
        if (!cancelled) setHeader({ state: null, line: null });
      }
    })();
    return () => { cancelled = true; };
  }, [agentType, configurable]);
  return header;
}

/** Sidebar counts where the data exists: live campaigns (Outbound) and upcoming meetings this agent booked. */
function useTabCounts(agentType, tabs) {
  const [counts, setCounts] = useState({});
  const hasCampaigns = tabs.some((t) => t.id === 'campaigns');
  const hasMeetings = tabs.some((t) => t.id === 'meetings');
  useEffect(() => {
    let cancelled = false;
    const set = (patch) => { if (!cancelled) setCounts((c) => ({ ...c, ...patch })); };
    if (hasCampaigns) {
      Promise.resolve().then(() => getVoiceCampaigns())
        .then((r) => set({ campaigns: (r?.data?.campaigns || []).filter((c) => c.status === 'processing').length }))
        .catch(() => {});
    }
    if (hasMeetings) {
      loadUpcomingMeetings(agentType, 1).then((found) => set({ meetings: found.total })).catch(() => {});
    }
    return () => { cancelled = true; };
  }, [agentType, hasCampaigns, hasMeetings]);
  return counts;
}

function WorkspaceSidebar({ agentType, tabs, activeTab, header, otherType, counts }) {
  const name = agentTypeLabel(agentType);
  return (
    <aside className="mk nvw-sidebar sticky top-0 z-40 flex h-screen w-[260px] shrink-0 flex-col" data-testid="workspace-sidebar">
      <div className="nvw-divider space-y-3 border-b px-4 py-4">
        <Link to="/agents" className="nvw-link inline-flex items-center gap-1 text-xs font-medium">
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" /> All agents
        </Link>
        <div className="flex items-start gap-3" data-testid="workspace-agent">
          <span aria-hidden="true" className="nvw-agent-icon grid h-10 w-10 shrink-0 place-items-center text-sm font-bold">
            {name.charAt(0)}
          </span>
          <div className="min-w-0">
            <p className="truncate font-semibold text-[var(--nvw-side-ink)]">{name}</p>
            {header.line && <p className="truncate text-xs text-[var(--nvw-side-muted,inherit)] opacity-80">{header.line}</p>}
            {header.state && (
              <Pill tone={STATE_TONES[header.state] || 'neutral'} data-testid="workspace-agent-state">{INSTANCE_STATE_LABELS[header.state]}</Pill>
            )}
          </div>
        </div>
        {otherType && (
          <Link to={workspacePath(otherType, 'overview')} className="nvw-link inline-flex items-center gap-1.5 text-xs font-medium">
            <ArrowLeftRight className="h-3.5 w-3.5" aria-hidden="true" /> Switch to {agentTypeLabel(otherType)}
          </Link>
        )}
      </div>
      <nav aria-label={`${name} sections`} className="flex-1 overflow-y-auto px-3 py-3">
        <ul className="flex flex-col gap-1">
          {tabs.map((tab) => {
            const active = tab.id === activeTab;
            const Icon = tab.icon;
            const count = counts[tab.id];
            return (
              <li key={tab.id}>
                <Link to={workspacePath(agentType, tab.id)} aria-current={active ? 'page' : undefined}
                  data-active={active ? 'true' : undefined}
                  className="nvw-item group relative flex items-center gap-3 rounded-xl px-3 py-2.5 text-[0.9rem] font-medium">
                  <Icon className="nvw-icon h-[18px] w-[18px] shrink-0" aria-hidden="true" />
                  <span className="flex-1">{tab.label}</span>
                  {count > 0 && (
                    <span className="rounded-full bg-primary/15 px-2 text-xs font-semibold" data-testid={`workspace-count-${tab.id}`}>
                      {count}
                    </span>
                  )}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
    </aside>
  );
}

function WorkspaceTopBar({ agentType, tab }) {
  const navigate = useNavigate();
  const [query, setQuery] = useState('');
  const name = agentTypeLabel(agentType);
  const submit = (e) => {
    e.preventDefault();
    const text = query.trim();
    navigate(`${workspacePath(agentType, 'call-logs')}${text ? `?search=${encodeURIComponent(text)}` : ''}`);
  };
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-6 py-3" data-testid="workspace-topbar">
      <nav aria-label="Breadcrumb">
        <ol className="flex items-center gap-1.5 text-sm text-muted-foreground">
          <li><Link to="/agents" className="hover:text-foreground">Agents</Link></li>
          <li aria-hidden="true">/</li>
          <li><Link to={workspacePath(agentType, 'overview')} className="hover:text-foreground">{name}</Link></li>
          <li aria-hidden="true">/</li>
          <li aria-current="page" className="font-semibold text-foreground">{tab.label}</li>
        </ol>
      </nav>
      <div className="flex items-center gap-3">
      <form role="search" onSubmit={submit} className="relative">
        <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
        <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} aria-label={`Search ${name} calls`}
          placeholder="Search calls by name, number or words"
          className="w-72 rounded-lg border border-border bg-card py-1.5 pl-8 pr-3 text-sm focus:outline-none focus:ring-2 focus:ring-primary" />
      </form>
      <NotificationBell />
      </div>
    </div>
  );
}

/** What a tab shows: the existing page, filtered to the agent type where it can be. */
function TabContent({ agentType, tabId }) {
  const { search } = useLocation();
  const base = workspacePath(agentType, tabId);
  switch (tabId) {
    case 'overview':
      return <AgentOverview key={agentType} agentType={agentType} />;
    case 'campaigns':
      return (
        <FeatureRoute features={CAMPAIGN_FEATURES} name="Voice campaigns">
          {/* Relative to /agents/:agentSlug (the route these Routes sit under). */}
          <Routes>
            <Route path="campaigns" element={<VoiceCampaigns />} />
            <Route path="campaigns/new" element={<CampaignBuilderPage />} />
            <Route path="campaigns/:campaignId" element={<VoiceCampaignDetail />} />
            <Route path="*" element={<Navigate to={base} replace />} />
          </Routes>
        </FeatureRoute>
      );
    case 'prospects':
      // Outbound works the whole prospect list. Inbound's tab is Callers (from its call logs); a caller's prospect
      // opens here too (?prospect=), in the prospect list.
      if (agentType === 'sdr_outbound') return <ProspectsHub agentType={agentType} />;
      return new URLSearchParams(search).has('prospect') ? <LeadsPage /> : <CallersPage agentType={agentType} />;
    case 'single-call':
      return <SingleCallPage />;
    case 'call-logs':
      return <CallLogsList agentType={agentType} />;
    case 'meetings':
      // The Meetings page's layout (upcoming on the left, the calendar on the right) with this agent's bookings.
      return <MeetingsPage agentType={agentType} />;
    case 'inbox':
      return <InboxPage agentType={agentType} />;
    case 'operations':
      return (
        <Routes>
          <Route path="operations" element={<Navigate to={`${base}/${OPERATIONS_TABS[0].id}`} replace />} />
          <Route path="operations/:tab" element={<ProtectedRoute><OperationsPage basePath={base} agentType={agentType} /></ProtectedRoute>} />
          <Route path="*" element={<Navigate to={base} replace />} />
        </Routes>
      );
    case 'catalog':
      return <FeatureRoute features={['product_catalog']} name="Catalog"><CatalogPage /></FeatureRoute>;
    default:
      return null;
  }
}

export default function AgentWorkspace({ agentType, tabId }) {
  const { user } = useAuth();
  const types = useWorkspaceTypes();
  const tabs = tabsFor(agentType, user);
  const header = useAgentHeader(agentType, user);
  const counts = useTabCounts(agentType, tabs);
  const tab = tabs.find((t) => t.id === tabId);

  // A tab this agent has not got (Campaigns in Inbound SDR), or one this user may not open: the Overview.
  if (!tab) return <Navigate to={workspacePath(agentType, 'overview')} replace />;

  const name = agentTypeLabel(agentType);
  if (tab.id === 'configuration') {
    // The editor is full screen (its own steps column and preview); its back link returns to this agent.
    return (
      <div className="min-h-screen bg-background">
        <RequirePermission perm={PERMISSIONS.AGENTS_VIEW}>
          <AgentConfigScreen agentType={agentType} back={{ to: workspacePath(agentType, 'overview'), label: name }} />
        </RequirePermission>
      </div>
    );
  }

  const unavailable = Array.isArray(types) && !types.includes(agentType);
  const otherType = (types || []).find((t) => t !== agentType && slugForType(t));
  return (
    <div className="app-shell-row bg-background" data-testid="agent-workspace" data-agent={slugForType(agentType)}>
      <WorkspaceSidebar agentType={agentType} tabs={tabs} activeTab={tab.id} header={header} otherType={otherType} counts={counts} />
      <div className="min-w-0 flex-1 overflow-y-auto">
        <WorkspaceTopBar agentType={agentType} tab={tab} />
        <div className="page-content">
          {unavailable ? (
            <div className="mx-auto max-w-xl py-12 text-center" role="alert">
              <p className="text-lg font-semibold">{name} isn&apos;t available to your organisation</p>
              <p className="mt-2 text-sm text-muted-foreground">
                <Link to="/agents" className="underline">Back to your agents</Link>
              </p>
            </div>
          ) : <TabContent agentType={agentType} tabId={tab.id} />}
        </div>
      </div>
    </div>
  );
}

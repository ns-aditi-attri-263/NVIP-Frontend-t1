// Which agent workspaces this organisation has, and the NEW MODE redirects from the old platform pages into them.

import { useEffect, useState } from 'react';
import { Navigate, useLocation, useParams } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { listAvailableAgentTypes } from '@/lib/api';
import { useAuth } from '@/lib/AuthContext';
import { canonicalAgentType } from '@/lib/agents';
import { featureOn } from '@/lib/rbac';
import { keepQuery } from '@/components/auth/ModeRoutes';
import { WORKSPACE_TYPES, preferredType, workspacePath } from '@/lib/agentWorkspace';

/**
 * The SDR agent types the organisation may use (GET /api/v1/agents/available?include=agent_types, `usable`),
 * Outbound first; `null` while loading, `[]` when none (or the list could not be loaded).
 */
export function useWorkspaceTypes(enabled = true) {
  const [types, setTypes] = useState(null);
  useEffect(() => {
    if (!enabled) return undefined;
    let cancelled = false;
    Promise.resolve().then(() => listAvailableAgentTypes())
      .then((res) => {
        const usable = new Set((res?.data || []).filter((entry) => entry.usable)
          .map((entry) => entry.agent_type || canonicalAgentType(entry.key)));
        if (!cancelled) setTypes(WORKSPACE_TYPES.filter((type) => usable.has(type)));
      })
      .catch(() => { if (!cancelled) setTypes([]); });
    return () => { cancelled = true; };
  }, [enabled]);
  return types;
}

function Waiting() {
  return (
    <div className="flex justify-center py-10" aria-busy="true">
      <Loader2 className="h-5 w-5 animate-spin text-primary" aria-label="Opening the agent" />
    </div>
  );
}

/**
 * An old platform page in NEW MODE: the same tab of an agent workspace (query string and hash kept); LEGACY MODE
 * renders `children` exactly as before.
 * - `outboundOnly` (campaigns, single call): always Outbound SDR's workspace.
 * - otherwise: Outbound SDR's if the organisation has it, else its first agent's; with none, the Agents page.
 * `rest(params)`: the part after the tab (a campaign id, an operations screen), from the old route's params.
 */
export function WorkspaceRedirect({ tab, outboundOnly = false, rest, children }) {
  const { user } = useAuth();
  const location = useLocation();
  const params = useParams();
  const newMode = featureOn(user, 'agent_instances');
  const types = useWorkspaceTypes(newMode && !outboundOnly);
  if (!newMode) return children;
  const tail = rest ? rest(params) : '';
  if (outboundOnly) return <Navigate to={keepQuery(workspacePath('sdr_outbound', tab, tail), location)} replace />;
  if (types === null) return <Waiting />;
  const type = preferredType(types);
  return <Navigate to={type ? keepQuery(workspacePath(type, tab, tail), location) : '/agents'} replace />;
}

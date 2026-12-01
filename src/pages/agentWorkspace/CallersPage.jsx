// Inbound SDR's Callers: the people who called it, from its call logs (GET /api/call-logs/callers?agent_type=), one
// row per caller number (normalized to E.164 by the backend). A caller whose number is a prospect's links to it; any
// other can be added as a prospect from the row (prefilled from the call). Nothing is created automatically.

import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { Loader2, Search, UserPlus } from 'lucide-react';
import OpsButton from '@/components/ops/OpsButton';
import { errorMessage } from '@/hooks/useApiAction';
import { createProspect, getCallers } from '@/lib/api';
import { workspacePath } from '@/lib/agentWorkspace';
import { formatCallTime } from '@/lib/voiceDashboard';
import { humanize } from './overviewParts';

export const INBOUND_SOURCE = 'Inbound call';

export default function CallersPage({ agentType }) {
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [adding, setAdding] = useState(null);

  useEffect(() => { const t = setTimeout(() => setQuery(search.trim()), 300); return () => clearTimeout(t); }, [search]);
  const load = useCallback(async () => {
    try {
      const res = await getCallers({ agent_type: agentType, ...(query ? { search: query } : {}) });
      setData(res.data);
      setError(null);
    } catch (e) {
      setError(errorMessage(e, 'The callers could not be loaded.'));
    }
  }, [agentType, query]);
  useEffect(() => { load(); }, [load]);

  const addAsProspect = async (caller) => {
    setAdding(caller.phone);
    try {
      await createProspect({ full_name: caller.name || caller.phone, phone: caller.phone, source: INBOUND_SOURCE });
      toast.success(`${caller.name || caller.phone} added as a prospect`);
      await load();
    } catch (e) {
      toast.error(errorMessage(e, 'Could not add the prospect'));
    } finally {
      setAdding(null);
    }
  };

  const rows = data?.callers || [];
  return (
    <div className="ops space-y-5" data-testid="callers-page">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Callers</h1>
          <p className="mt-1 text-sm text-muted-foreground">Everyone who called this agent’s number, newest first.</p>
        </div>
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search callers"
            placeholder="Name or number" className="w-64 rounded-lg border border-border bg-card py-1.5 pl-8 pr-3 text-sm focus:outline-none focus:ring-2 focus:ring-primary" />
        </div>
      </div>

      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      {!data && !error && <div className="flex justify-center py-10"><Loader2 className="h-5 w-5 animate-spin text-primary" aria-label="Loading callers" /></div>}
      {data && rows.length === 0 && (
        <p className="rounded-xl border border-dashed border-border p-10 text-center text-sm text-muted-foreground">
          {query ? 'No caller matches that search.' : 'No one has called yet.'}
        </p>
      )}
      {rows.length > 0 && (
        <div className="overflow-x-auto rounded-xl border border-border">
          <table className="w-full min-w-[760px] text-sm">
            <thead>
              <tr className="border-b border-border text-left text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                <th scope="col" className="px-4 py-2">Caller</th>
                <th scope="col" className="px-4 py-2 text-right">Calls</th>
                <th scope="col" className="px-4 py-2">Last call</th>
                <th scope="col" className="px-4 py-2">Outcome · reason</th>
                <th scope="col" className="px-4 py-2 text-right">Score</th>
                <th scope="col" className="px-4 py-2"><span className="sr-only">Prospect</span></th>
              </tr>
            </thead>
            <tbody>
              {rows.map((caller) => (
                <tr key={caller.phone} className="border-b border-border last:border-0" data-testid={`caller-${caller.phone}`}>
                  <td className="px-4 py-3">
                    <p className="font-semibold">{caller.name || 'Unknown caller'}</p>
                    <p className="text-xs tabular-nums text-muted-foreground">{caller.phone}</p>
                  </td>
                  <td className="px-4 py-3 text-right tabular-nums">{caller.calls}</td>
                  <td className="px-4 py-3">
                    <Link to={`${workspacePath(agentType, 'call-logs')}?call=${caller.last_call.id}`} className="tabular-nums hover:underline">
                      {formatCallTime(caller.last_call.at)}
                    </Link>
                  </td>
                  <td className="px-4 py-3 text-muted-foreground">
                    {[humanize(caller.last_call.outcome), caller.last_call.intent && humanize(caller.last_call.intent)].filter(Boolean).join(' · ')}
                  </td>
                  <td className="px-4 py-3 text-right tabular-nums">
                    {caller.prospect?.lead_score != null ? Math.round(caller.prospect.lead_score) : '—'}
                  </td>
                  <td className="px-4 py-3 text-right">
                    {caller.prospect ? (
                      <Link to={`${workspacePath(agentType, 'prospects')}?prospect=${caller.prospect.id}`}
                        className="text-xs font-semibold text-primary hover:underline">
                        Open prospect{caller.prospect.name && caller.prospect.name !== caller.name ? ` (${caller.prospect.name})` : ''}
                      </Link>
                    ) : (
                      <OpsButton size="sm" variant="outline" busy={adding === caller.phone} onClick={() => addAsProspect(caller)}>
                        <UserPlus className="h-3.5 w-3.5" aria-hidden="true" /> Add as prospect
                      </OpsButton>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {data?.truncated && <p className="text-xs text-muted-foreground">Showing callers from the most recent 5,000 calls.</p>}
    </div>
  );
}

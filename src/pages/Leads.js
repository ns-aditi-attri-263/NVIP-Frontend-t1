import { useState, useEffect, useCallback } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import ProspectTimeline from '@/components/ops/ProspectTimeline';
import EditLeadDialog from '@/components/leads/EditLeadDialog';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Checkbox } from '@/components/ui/checkbox';
import { ScrollArea } from '@/components/ui/scroll-area';
import { toast } from 'sonner';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Plus, Pencil, Search, Sparkles, X, ChevronRight, ChevronLeft, Users, Download, UserCog, ArrowRight, Archive, ArchiveRestore, Trash2 } from 'lucide-react';
import {
  getProspect, getProspects, createProspect,
  archiveProspect, restoreProspect, deleteProspect,
  bulkQualifyLeads, bulkAssignLeads, bulkUpdateStage,
  exportLeadsCSV, downloadBlob
} from '@/lib/api';
import { useAuth } from '@/lib/AuthContext';
import { formatCurrency, STAGE_OPTIONS } from '@/lib/utils';
import { DEPARTMENTS, LIST_INCLUDE, toLeadRow } from '@/lib/prospects';
import { StageBadge, PriorityBadge, StatusBadge } from '@/components/shared/StatusBadges';
import LeadScorePanel from '@/components/leads/LeadScorePanel';
import QualificationCard from '@/components/leads/QualificationCard';
import EngagementBadge from '@/components/leads/EngagementBadge';
import { leadDetailEntries } from '@/lib/leadDetails';
import { CLASSIFICATION_LABELS } from '@/lib/leadScoreLabels';
import usePolling from '@/hooks/usePolling';

// While a listed lead's score is being calculated (Pending Calculation: queued for the lead-score worker),
// or the lead just edited has a score due for recalculation, the list is read again every PENDING_RECHECK_MS,
// visible tab only, at most PENDING_RECHECKS times; creating or editing a lead allows that many again.
// Nothing is polled otherwise.  After the last check a lead still pending keeps saying so.
const PENDING_RECHECK_MS = 10000;
const PENDING_RECHECKS = 6;
const isPending = (lead) => lead.lead_score_summary?.classification === 'pending_calculation';
const isDue = (lead) => lead.lead_score_summary?.freshness_indicator === 'recalculation_due';
// The open lead's score panel reloads when its score is calculated, stops being current or becomes due
// for recalculation (an edit), so it never shows an outdated score as current.
const scoreVersion = (lead) => {
  const summary = lead.lead_score_summary || {};
  return `${summary.calculated_at || ''}:${summary.status || ''}:${summary.freshness_indicator || ''}`;
};

// Archive, restore and delete (Arpita, Nov 2026).  The backend enforces who may do what; these only hide
// buttons a person cannot use.  An archived lead is hidden from the list, not scored and never called.
const LEAD_ACTIONS = {
  archive: {
    run: archiveProspect, done: 'Lead archived', button: 'Archive',
    title: 'Archive this lead?',
    text: 'It leaves the Leads list and is not scored, put in campaigns or called until it is restored. You can find it under Archived.',
  },
  restore: {
    run: restoreProspect, done: 'Lead restored', button: 'Restore',
    title: 'Restore this lead?', text: 'It comes back to the Leads list and can be scored and called again.',
  },
  delete: {
    run: deleteProspect, done: 'Lead deleted', button: 'Delete',
    title: 'Delete this lead?',
    text: 'It disappears from every list. Its history is kept for the audit trail but it cannot be brought back here.',
  },
};

// The Score column: the number and its assessment, from the backend's summaries (no cut-offs here).
// The temperature (HOT/WARM/COLD) and freshness (RECALCULATION DUE / OUT OF DATE) chips are not shown
// in this list; a stale score's number is greyed out.  The lead's score panel still explains both.
function ScoreCell({ lead }) {
  const summary = lead.lead_score_summary;
  const assessment = lead.intent_assessment_status;
  return (
    <div className="flex flex-col items-end gap-1" data-testid={`score-cell-${lead.id}`}>
      {lead.ai_score != null ? (
        <span className={`text-sm font-medium tabular-nums ${summary?.status === 'stale' ? 'text-muted-foreground' : ''}`}>
          {lead.ai_score}
        </span>
      ) : isPending(lead) ? (
        // Still said after the page stops re-reading: the score has not been calculated yet.
        <span className="text-xs text-muted-foreground" title={CLASSIFICATION_LABELS.pending_calculation.help}>
          {CLASSIFICATION_LABELS.pending_calculation.label}
        </span>
      ) : <span className="text-xs text-muted-foreground">--</span>}
      {assessment && (
        <EngagementBadge compact label={assessment.engagement_label} latestAttempt={assessment.latest_attempt}
          secondaryBadge={assessment.secondary_badge} />
      )}
    </div>
  );
}

/** `agentType` (an agent workspace): an agent that answers calls lists only the prospects who called it. */
export default function LeadsPage({ agentType = '' }) {
  const { hasRole } = useAuth();
  const canArchive = hasRole('tenant_admin', 'manager');
  const canDelete = hasRole('tenant_admin');
  // 'active': the Leads list; 'archived': archived leads only, to restore or delete.
  const [view, setView] = useState('active');
  const archivedView = view === 'archived';
  const [confirm, setConfirm] = useState(null); // { action, lead }
  const [leads, setLeads] = useState([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [stageFilter, setStageFilter] = useState('all');
  const [selectedLead, setSelectedLead] = useState(null);
  const [showCreate, setShowCreate] = useState(false);
  const [editing, setEditing] = useState(false);
  const [selectedIds, setSelectedIds] = useState(new Set());
  const [bulkAction, setBulkAction] = useState('');
  const [bulkAssignTo, setBulkAssignTo] = useState('');
  const [bulkStage, setBulkStage] = useState('');
  const [bulkRunning, setBulkRunning] = useState(false);
  const [showBulkDialog, setShowBulkDialog] = useState(false);
  const [newLead, setNewLead] = useState({ name: '', email: '', phone: '', job_title: '', department: '', source: 'website', project: '', category: '', sub_category: '', budget_min: '', budget_max: '', location_preference: '', timeline: '', employment: '' });
  const [countryCode, setCountryCode] = useState('+91');

  const fetchLeads = useCallback(async () => {
    try {
      // Leads are prospects with a lead mapping or at QUALIFIED/CONVERTED.
      const params = { leads_only: true, limit: 500, include: LIST_INCLUDE };
      if (archivedView) params.archived = true;
      if (search) params.search = search;
      if (stageFilter && stageFilter !== 'all') params.stage = stageFilter;
      if (agentType) params.agent_type = agentType;
      const r = await getProspects(params);
      const rows = r.data.prospects.map(toLeadRow);
      setLeads(rows);
      setTotal(r.data.total);
      setSelectedLead((open) => {
        const row = open && rows.find((x) => x.id === open.id);
        return row && scoreVersion(row) !== scoreVersion(open)
          ? { ...open, ai_score: row.ai_score, lead_score_summary: row.lead_score_summary } : open;
      });
    } catch (e) { console.error(e); }
    setLoading(false);
  }, [search, stageFilter, archivedView, agentType]);

  const changeView = (next) => {
    setView(next);
    setSelectedLead(null);
    setSelectedIds(new Set());
  };

  const runLeadAction = async () => {
    if (!confirm) return;
    const { action, lead } = confirm;
    setConfirm(null);
    try {
      await LEAD_ACTIONS[action].run(lead.id);
      toast.success(LEAD_ACTIONS[action].done);
      setSelectedLead((open) => (open?.id === lead.id ? null : open));
      setLeads((rows) => rows.filter((r) => r.id !== lead.id));
      setTotal((n) => Math.max(0, n - 1));
    } catch (e) {
      toast.error(`${LEAD_ACTIONS[action].button} failed: ${e.response?.data?.detail || e.message}`);
      fetchLeads();
    }
  };

  useEffect(() => { fetchLeads(); }, [fetchLeads]);

  const [rechecks, setRechecks] = useState(0);
  // The lead just edited: its queued recalculation is waited for too (other "due" scores have no job to wait for).
  const [edited, setEdited] = useState(null);
  const awaited = (lead) => isPending(lead) || (lead.id === edited && isDue(lead));
  usePolling(() => { setRechecks((n) => n + 1); return fetchLeads(); }, PENDING_RECHECK_MS, [],
    { enabled: leads.some(awaited) && rechecks < PENDING_RECHECKS });

  // /leads?prospect=<id> (links from the Operations tabs) opens that prospect.
  const [searchParams] = useSearchParams();
  const linkedProspect = searchParams.get('prospect');
  // Opened from another screen in the app (not typed or reloaded): offer the way back to it.
  const location = useLocation();
  const navigate = useNavigate();
  const canGoBack = Boolean(linkedProspect) && location.key !== 'default';
  useEffect(() => {
    if (!linkedProspect) return;
    getProspect(linkedProspect).then((r) => setSelectedLead(toLeadRow(r.data))).catch(() => toast.error('That lead is not available to you.'));
  }, [linkedProspect]);

  // An archived lead has no detail panel (its score and history are not served until it is restored).
  const selectLead = (lead) => { if (!archivedView) setSelectedLead(lead); };
  // After an edit: the panel and the list row show the saved prospect.
  const leadSaved = (prospect) => {
    const row = toLeadRow(prospect);
    setRechecks(0);
    setEdited(row.id);
    setSelectedLead(row);
    setLeads((rows) => rows.map((r) => (r.id === row.id ? { ...r, ...row } : r)));
  };

  const handleCreate = async () => {
    try {
      const { name, email, phone, job_title, department, source, budget_min, budget_max, ...rest } = newLead;
      const trimmed = (phone || '').trim();
      // Details with no prospect column are kept in custom_fields.
      const custom_fields = Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== ''));
      if (budget_min) custom_fields.budget_min = parseFloat(budget_min);
      if (budget_max) custom_fields.budget_max = parseFloat(budget_max);
      await createProspect({
        full_name: name.trim(),
        email: email || null,
        phone: trimmed ? (trimmed.startsWith('+') ? trimmed : `${countryCode}${trimmed}`) : null,
        // Columns the lead score reads (seniority comes from the job title), not custom_fields.
        job_title: job_title.trim() || null,
        department: department || null,
        source: source || 'manual',
        custom_fields,
      });
      toast.success('Lead created');
      setRechecks(0);
      setShowCreate(false);
      setNewLead({ name: '', email: '', phone: '', job_title: '', department: '', source: 'website', project: '', category: '', sub_category: '', budget_min: '', budget_max: '', location_preference: '', timeline: '', employment: '' });
      fetchLeads();
    } catch (e) {
      toast.error('Failed to create lead');
    }
  };

  const toggleSelect = (id) => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleSelectAll = () => {
    if (selectedIds.size === leads.length) setSelectedIds(new Set());
    else setSelectedIds(new Set(leads.map(l => l.id)));
  };

  const handleBulkAction = async () => {
    const ids = Array.from(selectedIds);
    if (ids.length === 0) { toast.error('Select leads first'); return; }
    setBulkRunning(true);
    try {
      if (bulkAction === 'qualify') {
        const r = await bulkQualifyLeads(ids);
        toast.success(`Qualified ${r.data.success}/${r.data.total} leads`);
      } else if (bulkAction === 'assign' && bulkAssignTo) {
        const r = await bulkAssignLeads(ids, bulkAssignTo);
        toast.success(r.data.message);
      } else if (bulkAction === 'stage' && bulkStage) {
        const r = await bulkUpdateStage(ids, bulkStage);
        toast.success(r.data.message);
      }
      setShowBulkDialog(false);
      setSelectedIds(new Set());
      fetchLeads();
    } catch (e) {
      toast.error('Bulk action failed: ' + (e.response?.data?.detail || e.message));
    }
    setBulkRunning(false);
  };

  const handleExport = async () => {
    try {
      const r = await exportLeadsCSV();
      downloadBlob(r.data, 'leads_export.csv');
      toast.success('Leads exported to CSV');
    } catch (e) {
      toast.error('Export failed');
    }
  };

  return (
    <div className="flex gap-4 h-[calc(100vh-120px)]">
      {/* Left: Lead List */}
      <div className={`${selectedLead ? 'hidden xl:flex' : 'flex'} flex-col w-full xl:w-[55%] min-w-0`}>
        {/* Filters */}
        <div className="flex items-center gap-3 mb-4 flex-wrap">
          <div className="relative flex-1 min-w-[160px]">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
            <Input
              placeholder="Search leads..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="pl-9 bg-[hsl(var(--surface-2))] border-border"
              data-testid="leads-search"
            />
          </div>
          <Select value={stageFilter} onValueChange={setStageFilter}>
            <SelectTrigger className="w-[140px] bg-[hsl(var(--surface-2))] border-border" data-testid="leads-filter-stage-select">
              <SelectValue placeholder="Stage" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Stages</SelectItem>
              {STAGE_OPTIONS.map(s => (
                <SelectItem key={s.value} value={s.value}>{s.label}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={view} onValueChange={changeView}>
            <SelectTrigger className="w-[140px] bg-[hsl(var(--surface-2))] border-border" aria-label="Which leads" data-testid="leads-view-select">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="active">Active leads</SelectItem>
              <SelectItem value="archived">Archived</SelectItem>
            </SelectContent>
          </Select>

          {!archivedView && selectedIds.size > 0 && (
            <Button size="sm" variant="secondary" onClick={() => {
              setBulkAction('');
              setShowBulkDialog(true);
            }} className="bg-[hsl(var(--surface-2))]" data-testid="bulk-actions-button">
              <UserCog className="w-4 h-4 mr-1" /> Bulk ({selectedIds.size})
            </Button>
          )}

          <Button size="sm" variant="outline" onClick={handleExport} className="border-border" data-testid="export-leads-csv">
            <Download className="w-4 h-4 mr-1" /> CSV
          </Button>

          <Dialog open={showCreate} onOpenChange={setShowCreate}>
            <DialogTrigger asChild>
              <Button size="sm" className="ai-btn-glow bg-primary text-primary-foreground hover:bg-[hsl(173_80%_32%)]" data-testid="add-lead-button">
                <Plus className="w-4 h-4 mr-1" /> Add Lead
              </Button>
            </DialogTrigger>
            <DialogContent className="bg-card border-border max-w-lg">
              <DialogHeader>
                <DialogTitle className="font-display">Add New Lead</DialogTitle>
              </DialogHeader>
              <div className="grid grid-cols-2 gap-3">
                <Input placeholder="Name *" value={newLead.name} onChange={e => setNewLead({...newLead, name: e.target.value})} className="bg-[hsl(var(--surface-2))] border-border" data-testid="lead-name-input" />
                <Input placeholder="Email" value={newLead.email} onChange={e => setNewLead({...newLead, email: e.target.value})} className="bg-[hsl(var(--surface-2))] border-border" />
                <div className="flex items-center gap-2">
                  <Select value={countryCode} onValueChange={setCountryCode}>
                    <SelectTrigger className="w-[110px] bg-[hsl(var(--surface-2))] border-border" aria-label="Country code">
                      <SelectValue placeholder="Code" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="+1">+1</SelectItem>
                      <SelectItem value="+44">+44</SelectItem>
                      <SelectItem value="+61">+61</SelectItem>
                      <SelectItem value="+65">+65</SelectItem>
                      <SelectItem value="+91">+91</SelectItem>
                      <SelectItem value="+971">+971</SelectItem>
                    </SelectContent>
                  </Select>
                  <Input
                    placeholder="Phone"
                    value={newLead.phone}
                    onChange={e => setNewLead({...newLead, phone: e.target.value})}
                    className="bg-[hsl(var(--surface-2))] border-border flex-1"
                  />
                </div>
                <Input placeholder="Job Title" value={newLead.job_title} onChange={e => setNewLead({...newLead, job_title: e.target.value})} className="bg-[hsl(var(--surface-2))] border-border" />
                <select aria-label="Department" value={newLead.department} onChange={e => setNewLead({...newLead, department: e.target.value})} className="h-9 rounded-md border border-border bg-[hsl(var(--surface-2))] px-3 text-sm">
                  <option value="">Department (from job title)</option>
                  {DEPARTMENTS.map(d => <option key={d} value={d}>{d}</option>)}
                </select>
                <Input placeholder="Source" value={newLead.source} onChange={e => setNewLead({...newLead, source: e.target.value})} className="bg-[hsl(var(--surface-2))] border-border" />
                <Input placeholder="Project" value={newLead.project} onChange={e => setNewLead({...newLead, project: e.target.value})} className="bg-[hsl(var(--surface-2))] border-border col-span-2" />
                <Input placeholder="Category" value={newLead.category} onChange={e => setNewLead({...newLead, category: e.target.value})} className="bg-[hsl(var(--surface-2))] border-border" />
                <Input placeholder="Sub Category" value={newLead.sub_category} onChange={e => setNewLead({...newLead, sub_category: e.target.value})} className="bg-[hsl(var(--surface-2))] border-border" />
                <Input placeholder="Budget Min" type="number" value={newLead.budget_min} onChange={e => setNewLead({...newLead, budget_min: e.target.value})} className="bg-[hsl(var(--surface-2))] border-border" />
                <Input placeholder="Budget Max" type="number" value={newLead.budget_max} onChange={e => setNewLead({...newLead, budget_max: e.target.value})} className="bg-[hsl(var(--surface-2))] border-border" />
                <Input placeholder="Location" value={newLead.location_preference} onChange={e => setNewLead({...newLead, location_preference: e.target.value})} className="bg-[hsl(var(--surface-2))] border-border" />
                <Input placeholder="Timeline" value={newLead.timeline} onChange={e => setNewLead({...newLead, timeline: e.target.value})} className="bg-[hsl(var(--surface-2))] border-border" />
                <Input placeholder="Employment" value={newLead.employment} onChange={e => setNewLead({...newLead, employment: e.target.value})} className="bg-[hsl(var(--surface-2))] border-border col-span-2" />
              </div>
              <Button onClick={handleCreate} disabled={!newLead.name} className="mt-2 bg-primary text-primary-foreground" data-testid="create-lead-submit">
                Create Lead
              </Button>
            </DialogContent>
          </Dialog>
        </div>

        {/* Lead Table with Checkboxes */}
        <Card className="card-base flex-1 overflow-hidden">
          <ScrollArea className="h-full">
            <Table data-testid="leads-table" className="[&_th]:px-2 [&_td]:px-2">
              <TableHeader className="sticky top-0 z-10">
                <TableRow className="bg-[hsl(var(--surface-3))] hover:bg-[hsl(var(--surface-3))]">
                  {!archivedView && (
                    <TableHead className="w-10">
                      <Checkbox checked={selectedIds.size === leads.length && leads.length > 0} onCheckedChange={toggleSelectAll} data-testid="select-all-leads" />
                    </TableHead>
                  )}
                  <TableHead className="text-xs font-semibold">Name</TableHead>
                  <TableHead className="text-xs font-semibold">Stage</TableHead>
                  <TableHead className="text-xs font-semibold">Status</TableHead>
                  <TableHead className="text-xs font-semibold text-right">Score</TableHead>
                  <TableHead className="text-xs font-semibold">Budget</TableHead>
                  <TableHead className="text-xs font-semibold">Assigned</TableHead>
                  {archivedView && (canArchive || canDelete) && <TableHead className="text-xs font-semibold text-right">Actions</TableHead>}
                </TableRow>
              </TableHeader>
              <TableBody>
                {leads.map(lead => (
                  <TableRow
                    key={lead.id}
                    className={`table-row-hover ${selectedLead?.id === lead.id ? 'bg-[hsl(var(--surface-2))]' : ''}`}
                    data-testid={`lead-row-${lead.id}`}
                  >
                    {!archivedView && (
                      <TableCell onClick={(e) => e.stopPropagation()}>
                        <Checkbox checked={selectedIds.has(lead.id)} onCheckedChange={() => toggleSelect(lead.id)} />
                      </TableCell>
                    )}
                    <TableCell onClick={() => selectLead(lead)}>
                      <div className="max-w-[12rem]">
                        <p className="text-sm font-medium truncate">{lead.name}</p>
                        <p className="text-xs text-muted-foreground truncate" title={lead.email || lead.phone}>{lead.email || lead.phone}</p>
                      </div>
                    </TableCell>
                    <TableCell onClick={() => selectLead(lead)}><StageBadge stage={lead.stage} /></TableCell>
                    <TableCell onClick={() => selectLead(lead)}>
                      <div className="flex items-center gap-2">
                        <StatusBadge status={lead.status} />
                        {lead.retry_count > 0 && (
                          <span className="text-[10px] text-muted-foreground border border-border px-1 rounded-sm">
                            R:{lead.retry_count}
                          </span>
                        )}
                      </div>
                    </TableCell>
                    <TableCell className="text-right" onClick={() => selectLead(lead)}>
                      <ScoreCell lead={lead} />
                    </TableCell>
                    <TableCell className="text-sm" onClick={() => selectLead(lead)}>
                      {lead.budget_max ? formatCurrency(lead.budget_max) : '--'}
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground" onClick={() => selectLead(lead)}>{lead.assigned_to || '--'}</TableCell>
                    {archivedView && (canArchive || canDelete) && (
                      <TableCell className="text-right whitespace-nowrap">
                        {canArchive && (
                          <Button variant="outline" size="sm" className="border-border mr-1"
                            onClick={() => setConfirm({ action: 'restore', lead })} aria-label={`Restore ${lead.name}`}>
                            <ArchiveRestore className="w-3.5 h-3.5 mr-1" /> Restore
                          </Button>
                        )}
                        {canDelete && (
                          <Button variant="outline" size="sm" className="border-border text-red-600"
                            onClick={() => setConfirm({ action: 'delete', lead })} aria-label={`Delete ${lead.name}`}>
                            <Trash2 className="w-3.5 h-3.5 mr-1" /> Delete
                          </Button>
                        )}
                      </TableCell>
                    )}
                  </TableRow>
                ))}
                {leads.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={7} className="text-center py-12">
                      <div className="flex flex-col items-center">
                        <div className="w-12 h-12 rounded-full bg-slate-50 flex items-center justify-center mb-3">
                          <Users className="w-6 h-6 text-slate-400" />
                        </div>
                        <p className="text-sm font-medium text-muted-foreground">{loading ? 'Loading leads...' : archivedView ? 'No archived leads' : 'No leads found'}</p>
                        <p className="text-xs text-muted-foreground mt-1">{loading ? 'Fetching your data' : archivedView ? 'Archived leads appear here until they are restored.' : 'Try adjusting your filters or add a new lead.'}</p>
                      </div>
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </ScrollArea>
        </Card>
        <p className="text-xs text-muted-foreground mt-2">{total} {archivedView ? 'archived leads' : 'leads total'}</p>
      </div>

      {/* Right: Lead Detail */}
      <div className={`${selectedLead ? 'flex' : 'hidden xl:flex'} flex-col w-full xl:w-[45%] min-w-0`}>
        {selectedLead ? (
          <Card className="bg-card border-border flex-1 overflow-hidden">
            <ScrollArea className="h-full">
              <div className="p-5">
                {canGoBack && (
                  <Button variant="ghost" size="sm" onClick={() => navigate(-1)} className="-ml-2 mb-2 gap-1 text-muted-foreground">
                    <ChevronLeft className="w-4 h-4" aria-hidden="true" /> Back
                  </Button>
                )}
                {/* Header */}
                <div className="flex items-start justify-between mb-4">
                  <div>
                    <h3 className="font-display text-lg font-semibold">{selectedLead.name}</h3>
                    <p className="text-sm text-muted-foreground">{selectedLead.email} | {selectedLead.phone}</p>
                    <div className="flex items-center gap-2 mt-2">
                      <StageBadge stage={selectedLead.stage} />
                      {selectedLead.ai_priority && <PriorityBadge priority={selectedLead.ai_priority} />}
                    </div>
                  </div>
                  <div className="flex items-center gap-1">
                    <Button variant="outline" size="sm" onClick={() => setEditing(true)} className="border-border">
                      <Pencil className="w-3.5 h-3.5 mr-1" /> Edit
                    </Button>
                    {canArchive && (
                      <Button variant="outline" size="sm" onClick={() => setConfirm({ action: 'archive', lead: selectedLead })} className="border-border">
                        <Archive className="w-3.5 h-3.5 mr-1" /> Archive
                      </Button>
                    )}
                    {canDelete && (
                      <Button variant="outline" size="sm" onClick={() => setConfirm({ action: 'delete', lead: selectedLead })} className="border-border text-red-600">
                        <Trash2 className="w-3.5 h-3.5 mr-1" /> Delete
                      </Button>
                    )}
                    <Button variant="ghost" size="icon" aria-label="Close the lead" onClick={() => setSelectedLead(null)}>
                      <X className="w-4 h-4" />
                    </Button>
                  </div>
                </div>

                <LeadScorePanel
                  key={`${selectedLead.id}:${scoreVersion(selectedLead)}`}
                  prospectId={selectedLead.id}
                  onScored={(s) => setLeads((rows) => rows.map((r) => (r.id === selectedLead.id ? {
                    ...r,
                    ai_score: Math.round(s.lead_score),
                    lead_score_summary: {
                      ...(r.lead_score_summary || {}), lead_score: s.lead_score, status: s.status,
                      temperature_display: s.temperature_display, freshness_indicator: s.freshness_indicator,
                    },
                  } : r)))}
                >
                    {/* Only the details this lead has: an empty one is left out rather than shown as N/A. */}
                    <div className="grid grid-cols-2 gap-2 text-sm">
                      {(selectedLead.budget_min || selectedLead.budget_max) && (
                        <div><span className="text-muted-foreground">Budget:</span> <span>{[selectedLead.budget_min, selectedLead.budget_max].filter(Boolean).map(formatCurrency).join(' - ')}</span></div>
                      )}
                      {selectedLead.timeline && <div><span className="text-muted-foreground">Timeline:</span> <span>{selectedLead.timeline}</span></div>}
                      {selectedLead.project && <div><span className="text-muted-foreground">Project:</span> <span>{selectedLead.project}</span></div>}
                      {(selectedLead.category || selectedLead.sub_category) && (
                        <div><span className="text-muted-foreground">Category:</span> <span>{[selectedLead.category, selectedLead.sub_category].filter(Boolean).join(' / ')}</span></div>
                      )}
                      {selectedLead.source && <div><span className="text-muted-foreground">Source:</span> <span>{selectedLead.source}</span></div>}
                      {[selectedLead.city, selectedLead.state, selectedLead.country].some(Boolean) && (
                        <div><span className="text-muted-foreground">Location:</span> <span>{[selectedLead.city, selectedLead.state, selectedLead.country].filter(Boolean).join(', ')}</span></div>
                      )}
                      {selectedLead.job_title && <div><span className="text-muted-foreground">Job title:</span> <span>{selectedLead.job_title}</span></div>}
                      {selectedLead.seniority && <div><span className="text-muted-foreground">Seniority:</span> <span>{selectedLead.seniority}</span></div>}
                      {selectedLead.department && <div><span className="text-muted-foreground">Department:</span> <span>{selectedLead.department}</span></div>}
                      {/* Every other detail the lead has (imported columns, CRM extras), by its own name. */}
                      {leadDetailEntries(selectedLead, { except: ['budget_min', 'budget_max', 'timeline', 'project', 'category', 'sub_category'] }).map((d) => (
                        <div key={d.key} className="min-w-0 break-words"><span className="text-muted-foreground">{d.label}:</span> <span dir="auto">{d.value}</span></div>
                      ))}
                    </div>
                </LeadScorePanel>

                {/* AI Summary */}
                {selectedLead.ai_summary && (
                  <div className="mb-4 p-3 rounded-lg border border-border bg-[hsl(var(--surface-2))]">
                    <p className="text-xs text-muted-foreground mb-1 flex items-center gap-1"><Sparkles className="w-3 h-3" /> AI Summary</p>
                    <p className="text-sm">{selectedLead.ai_summary}</p>
                    {selectedLead.ai_next_actions?.length > 0 && (
                      <div className="mt-2">
                        <p className="text-xs text-muted-foreground">Recommended Actions:</p>
                        <ul className="text-xs mt-1 space-y-1">
                          {selectedLead.ai_next_actions.map((a, i) => (
                            <li key={i} className="flex items-start gap-1"><ChevronRight className="w-3 h-3 mt-0.5 text-primary shrink-0" /> {a}</li>
                          ))}
                        </ul>
                      </div>
                    )}
                    {selectedLead.ai_risks?.length > 0 && (
                      <div className="mt-2">
                        <p className="text-xs text-muted-foreground">Risks:</p>
                        <ul className="text-xs mt-1 space-y-1">
                          {selectedLead.ai_risks.map((r, i) => (
                            <li key={i} className="text-[hsl(38,92%,65%)]">{r}</li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </div>
                )}

                {/* The latest qualification result from conversion handling. */}
                <QualificationCard prospectId={selectedLead.id} />

                {/* Calls, stage changes, appointment and do-not-call events in one list. */}
                <section aria-labelledby="prospect-timeline">
                  <h4 id="prospect-timeline" className="text-sm font-semibold mb-3">Timeline</h4>
                  <ProspectTimeline prospectId={selectedLead.id} />
                </section>
              </div>
            </ScrollArea>
          </Card>
        ) : (
          <Card className="bg-card border-border flex-1 flex items-center justify-center">
            <div className="text-center">
              <Users className="w-12 h-12 text-muted-foreground/30 mx-auto mb-3" />
              <p className="text-sm text-muted-foreground">Select a lead to view details</p>
            </div>
          </Card>
        )}
      </div>

      {selectedLead && <EditLeadDialog open={editing} onOpenChange={setEditing} lead={selectedLead} onSaved={leadSaved} />}

      <AlertDialog open={!!confirm} onOpenChange={(open) => !open && setConfirm(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{confirm && LEAD_ACTIONS[confirm.action].title}</AlertDialogTitle>
            <AlertDialogDescription>
              {confirm && <><strong>{confirm.lead.name}</strong>: {LEAD_ACTIONS[confirm.action].text}</>}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={runLeadAction}
              className={confirm?.action === 'delete' ? 'bg-red-600 text-white hover:bg-red-700' : undefined}>
              {confirm && LEAD_ACTIONS[confirm.action].button}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Bulk Action Dialog */}
      <Dialog open={showBulkDialog} onOpenChange={setShowBulkDialog}>
        <DialogContent className="bg-card border-border max-w-md">
          <DialogHeader>
            <DialogTitle className="font-display">Bulk Actions ({selectedIds.size} leads)</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <Select value={bulkAction} onValueChange={setBulkAction}>
              <SelectTrigger className="bg-[hsl(var(--surface-2))] border-border" data-testid="bulk-action-select">
                <SelectValue placeholder="Choose Action" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="qualify">AI Qualify All</SelectItem>
                <SelectItem value="assign">Assign To</SelectItem>
                <SelectItem value="stage">Update Stage</SelectItem>
              </SelectContent>
            </Select>

            {bulkAction === 'assign' && (
              <Select value={bulkAssignTo} onValueChange={setBulkAssignTo}>
                <SelectTrigger className="bg-[hsl(var(--surface-2))] border-border">
                  <SelectValue placeholder="Assign to..." />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="Priya Sharma">Priya Sharma</SelectItem>
                  <SelectItem value="Amit Patel">Amit Patel</SelectItem>
                  <SelectItem value="Neha Gupta">Neha Gupta</SelectItem>
                  <SelectItem value="Rahul Verma">Rahul Verma</SelectItem>
                </SelectContent>
              </Select>
            )}

            {bulkAction === 'stage' && (
              <Select value={bulkStage} onValueChange={setBulkStage}>
                <SelectTrigger className="bg-[hsl(var(--surface-2))] border-border">
                  <SelectValue placeholder="New Stage" />
                </SelectTrigger>
                <SelectContent>
                  {STAGE_OPTIONS.map(s => (
                    <SelectItem key={s.value} value={s.value}>{s.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}

            {bulkAction === 'qualify' && (
              <p className="text-xs text-muted-foreground">
                This will run AI qualification on {selectedIds.size} leads sequentially. This may take a few minutes.
              </p>
            )}

            <Button
              onClick={handleBulkAction}
              disabled={!bulkAction || bulkRunning || (bulkAction === 'assign' && !bulkAssignTo) || (bulkAction === 'stage' && !bulkStage)}
              className="w-full bg-primary text-primary-foreground"
              data-testid="bulk-action-execute"
            >
              {bulkRunning ? 'Processing...' : `Execute on ${selectedIds.size} leads`}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

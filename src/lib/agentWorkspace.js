// The agent workspaces (NEW MODE: agent_instances on). Each SDR agent type has its own area at
// /agents/<slug>/<tab>[/<rest>]: its own tabs, each filtered to that agent type where the backend can filter
// (call logs, Overview numbers and meetings). Tenants only ever see the readable slugs; this file is the one place
// that maps slug <-> agent type. LEGACY MODE never uses any of it.

import {
  CalendarClock, ClipboardCheck, Inbox as InboxIcon, LayoutDashboard, Megaphone, Package, Phone, PhoneCall,
  Settings2, Users,
} from 'lucide-react';
import {
  CAMPAIGN_FEATURES, PERMISSIONS, canViewOperations, featureEnabled, featuresEnabled, hasPermission,
} from '@/lib/rbac';

const OUTBOUND = 'sdr_outbound';
const INBOUND = 'sdr_inbound';

export const WORKSPACE_SLUGS = Object.freeze({ [OUTBOUND]: 'outbound-sdr', [INBOUND]: 'inbound-sdr' });
const TYPES_BY_SLUG = Object.freeze(Object.fromEntries(Object.entries(WORKSPACE_SLUGS).map(([type, slug]) => [slug, type])));
// Raw keys that once named an agent in a URL (/agents/sdr_outbound: the old configuration page). `sdr` is the legacy
// catalog key of Outbound SDR.
const RAW_KEYS = Object.freeze({ sdr: OUTBOUND, [OUTBOUND]: OUTBOUND, [INBOUND]: INBOUND });

/** The agent type a workspace slug names (`outbound-sdr` -> `sdr_outbound`), or null. */
export const typeForSlug = (slug) => TYPES_BY_SLUG[slug] || null;
/** The slug of an agent type (`sdr_outbound` -> `outbound-sdr`), or null for an agent type with no workspace. */
export const slugForType = (type) => WORKSPACE_SLUGS[RAW_KEYS[type] || type] || null;
/** The agent type an old raw-key URL names (`/agents/sdr_inbound`), or null. */
export const typeForRawKey = (key) => RAW_KEYS[key] || null;
/** The agent types that have a workspace, Outbound first. */
export const WORKSPACE_TYPES = Object.freeze([OUTBOUND, INBOUND]);

const BOTH = [OUTBOUND, INBOUND];

/**
 * The tabs, in order. `types`: the agent types that have it; `allowed(user)`: the same rule the platform route
 * applied before (a tab the user could not open is not listed).
 */
export const WORKSPACE_TABS = Object.freeze([
  { id: 'overview', label: 'Overview', icon: LayoutDashboard, types: BOTH },
  { id: 'campaigns', label: 'Campaigns', icon: Megaphone, types: [OUTBOUND],
    allowed: (user) => featuresEnabled(user, CAMPAIGN_FEATURES) },
  // Inbound SDR's prospects are the people who called it.
  { id: 'prospects', label: 'Prospects', labels: { [INBOUND]: 'Callers' }, icon: Users, types: BOTH },
  { id: 'single-call', label: 'Single call', icon: PhoneCall, types: [OUTBOUND] },
  { id: 'call-logs', label: 'Call logs', icon: Phone, types: BOTH },
  // The Meetings page (calendar), open to everyone as the platform's /meetings was.
  { id: 'meetings', label: 'Meetings', icon: CalendarClock, types: BOTH },
  { id: 'inbox', label: 'Inbox', icon: InboxIcon, types: BOTH },
  { id: 'operations', label: 'Operations', icon: ClipboardCheck, types: BOTH,
    allowed: (user) => canViewOperations(user) || featureEnabled(user, 'appointment_booking') },
  { id: 'catalog', label: 'Product catalog', icon: Package, types: BOTH,
    allowed: (user) => featureEnabled(user, 'product_catalog') },
  { id: 'configuration', label: 'Configuration', icon: Settings2, types: BOTH,
    allowed: (user) => hasPermission(user, PERMISSIONS.AGENTS_VIEW) },
]);

/** The tabs this user has in this agent type's workspace, each with the label it has there. */
export const tabsFor = (type, user) => WORKSPACE_TABS
  .filter((tab) => tab.types.includes(type) && (!tab.allowed || tab.allowed(user)))
  .map((tab) => (tab.labels?.[type] ? { ...tab, label: tab.labels[type] } : tab));

/** `/agents/<slug>/<tab>[/<rest>]` for an agent type (raw keys accepted). */
export function workspacePath(type, tab = 'overview', rest = '') {
  const slug = slugForType(type);
  if (!slug) return '/agents';
  const tail = String(rest || '').replace(/^\/+/, '');
  return `/agents/${slug}/${tab}${tail ? `/${tail}` : ''}`;
}

/** The workspace of the first of `types` (Outbound if the tenant has it), else null. */
export function preferredType(types) {
  return WORKSPACE_TYPES.find((type) => (types || []).includes(type)) || null;
}

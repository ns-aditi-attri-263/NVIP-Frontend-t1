import { fromOldPitch, goalLabel } from '@/lib/campaignBrief';
import { cn } from '@/lib/utils';

const Tag = () => <span className="ml-1 rounded bg-muted px-1 py-0.5 text-[10px] text-muted-foreground">from old pitch</span>;

/** The campaign's goal and brief as calls get them (GET /api/campaigns/{id}), marking fields derived from the old pitch. */
export default function CampaignBriefCard({ campaign }) {
  const brief = campaign?.brief;
  if (!brief && !campaign?.goal) return null;
  const sources = campaign.brief_sources || {};
  const rows = [
    ['goal', 'Goal', goalLabel(campaign.goal)],
    ['priority', 'Priority', campaign.priority ?? null],
    ['spoken_name', 'Spoken name', brief?.spoken_name],
    ['call_purpose', 'Call purpose', brief?.call_purpose],
    ['value_proposition', 'Value proposition', brief?.value_proposition],
    ['key_points', 'Key points', brief?.key_points?.join(' · ')],
    ['offer', 'Offer', brief?.offer?.text ? `${brief.offer.text}${brief.offer.enabled ? '' : ' (off)'}` : null],
    ['qualification_overrides', 'Questions', brief?.qualification_overrides?.length
      ? `${brief.qualification_overrides.length} of its own` : "The agent's defaults"],
  ].filter(([, , value]) => value != null && value !== '');
  return (
    // Full width of the overview grid; long values (call purpose) take a whole row, short ones sit two to a row.
    <section className="ops-card p-4 lg:col-span-3" data-testid="campaign-brief">
      <h3 className="text-sm font-semibold">Brief</h3>
      <dl className="mt-3 grid gap-x-8 gap-y-3 text-sm sm:grid-cols-2">
        {rows.map(([key, label, value]) => (
          <div key={key} className={cn('min-w-0', String(value).length > 80 && 'sm:col-span-2')}>
            <dt className="text-xs text-muted-foreground">{label}</dt>
            <dd className="mt-0.5 break-words">{value}{fromOldPitch(sources, key) && <Tag />}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

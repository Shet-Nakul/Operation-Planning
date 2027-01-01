import { useState } from 'react';
import { CalendarCheck, Trash2 } from 'lucide-react';
import CatalogSelect from '../../ui/CatalogSelect';
import { useConfirm } from '../../ui/ConfirmDialog';
import type { ServerLeaveType } from '../../../services/api-catalogs';
import {
  PREFERRED_SHIFTS_KEY,
  derivePreferredShiftKey,
  type EntitlementPeriod,
  entitlementLabel,
  entitlementStatus,
  entitlementUnit,
} from '../../../lib/leaveEntitlements';

const STATUS_NOTE: Record<string, { label: string; className: string; hint: string }> = {
  inactive: { label: 'Inactive', className: 'text-amber-700', hint: 'This leave type is inactive, so staff cannot request it.' },
  unlinked: { label: 'No leave type', className: 'text-red-700', hint: 'Staff can\u2019t request this. Link a leave type to it in Rostering settings \u2192 Leave Types.' },
  legacy: { label: 'Older format', className: 'text-slate-600', hint: 'Older key that can\u2019t be linked to a leave type. Ask the server team before removing it, because staff balances use it.' },
};

interface AnnualEntitlementsProps {
  entitlements: Record<string, number>;
  setEntitlements: (value: Record<string, number>) => void;
  leaveTypes: ServerLeaveType[];
}

export default function AnnualEntitlements({ entitlements, setEntitlements, leaveTypes }: AnnualEntitlementsProps) {
  const [confirm, confirmDialog] = useConfirm();
  const [preferredName, setPreferredName] = useState('');
  const [preferredPeriod, setPreferredPeriod] = useState<EntitlementPeriod>('monthly');
  const [preferredError, setPreferredError] = useState('');
  const entries = Object.entries(entitlements)
    .sort(([a], [b]) => entitlementLabel(a, leaveTypes).localeCompare(entitlementLabel(b, leaveTypes)));

  const addOptions = [
    ...leaveTypes
      .filter(item => item.entitlement_key && String(item.status ?? 'ACTIVE').toUpperCase() !== 'INACTIVE')
      .map(item => ({ value: item.entitlement_key as string, label: `${item.name} (${entitlementUnit(item.entitlement_key as string)})` })),
    { value: PREFERRED_SHIFTS_KEY, label: `Preferred shift credits (${entitlementUnit(PREFERRED_SHIFTS_KEY)})` },
  ].filter(option => entitlements[option.value] === undefined);

  const update = (key: string, value: string) => {
    const next = value === '' ? 0 : Number(value);
    if (!Number.isInteger(next) || next < 0) return;
    setEntitlements({ ...entitlements, [key]: next });
  };
  const remove = (key: string) => {
    const next = { ...entitlements };
    delete next[key];
    setEntitlements(next);
  };

  return (
    <div className="bg-white p-6 rounded-2xl space-y-6 shadow-sm border border-slate-100">
      {confirmDialog}
      <h2 className="text-sm font-bold text-primary uppercase tracking-wider flex items-center gap-2">
        <CalendarCheck className="w-5 h-5" />
        Entitlements
      </h2>

      <p className="text-xs font-medium leading-relaxed text-slate-500">
        Choose which leave types from the Leave Types catalog are part of this contract. Staff on this contract receive these balances.
      </p>
      <p className="text-xs font-medium leading-relaxed text-amber-700 bg-amber-50 border border-amber-100 rounded-xl px-3 py-2">
        Editing this contract does not immediately change existing staff balances.
      </p>

      <div className="space-y-4">
        {entries.map(([key, value]) => {
          const note = STATUS_NOTE[entitlementStatus(key, leaveTypes)];
          return (
          <div key={key} className="flex items-start justify-between gap-3 p-4 bg-slate-50 rounded-xl border border-slate-100/50">
            <div className="min-w-0 flex-1">
              <p className="text-sm font-bold text-slate-900 break-words">
                {entitlementLabel(key, leaveTypes)}
                {note && <span className={`ml-2 text-[10px] font-bold uppercase ${note.className}`}>{note.label}</span>}
              </p>
              <p className="mt-0.5 font-mono text-[10px] text-slate-400 break-all">{key}</p>
              {note && <p className={`mt-1 text-[11px] font-medium ${note.className}`}>{note.hint}</p>}
              <div className="mt-2 flex items-center gap-2">
                <input
                  type="number"
                  min={0}
                  step={1}
                  aria-label={`${entitlementLabel(key, leaveTypes)} value`}
                  value={value}
                  onChange={(event) => update(key, event.target.value)}
                  className="w-24 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xl font-black text-slate-900"
                />
                <span className="text-sm font-medium text-slate-400">{entitlementUnit(key)}</span>
              </div>
            </div>
            <button
              type="button"
              aria-label={`Remove ${entitlementLabel(key, leaveTypes)}`}
              title="Remove from contract"
              onClick={async () => {
                if (await confirm({ title: 'Remove entitlement?', message: <>Remove <span className="font-semibold">{entitlementLabel(key, leaveTypes)}</span> from this contract?</>, confirmLabel: 'Remove', tone: 'danger' })) remove(key);
              }}
              className="p-2 rounded-xl bg-white border border-slate-200 text-slate-500 hover:text-red-700 hover:bg-red-50 disabled:opacity-50"
            >
              <Trash2 size={16} />
            </button>
          </div>
          );
        })}
        {!entries.length && <p className="text-xs text-slate-500">No entitlements added to this contract yet.</p>}
      </div>

      <div className="space-y-1.5">
        <label className="text-[10px] font-bold text-slate-400 uppercase px-1 tracking-wider">Add entitlement</label>
        <CatalogSelect
          value=""
          onChange={(key) => { if (key) setEntitlements({ ...entitlements, [key]: 0 }); }}
          options={addOptions}
          placeholder="Select a leave type..."
          emptyLabel={leaveTypes.length ? 'All entitlements added' : 'Create leave types in Rostering settings first'}
        />
      </div>
      <div className="space-y-2 border-t border-slate-100 pt-4">
        <p className="text-xs font-bold text-slate-700">Add preferred shift credits</p>
        <p className="text-xs text-slate-500">Choose a period and optionally name the credit balance, for example Night.</p>
        <div className="flex flex-wrap gap-2">
          <label className="text-xs font-semibold text-slate-600">Period
            <CatalogSelect
              value={preferredPeriod}
              onChange={value => setPreferredPeriod(value as EntitlementPeriod)}
              options={[{ value: 'monthly', label: 'Monthly' }, { value: 'yearly', label: 'Yearly' }]}
              className="ml-2 inline-block w-36 align-middle"
            />
          </label>
          <label className="text-xs font-semibold text-slate-600">Name (optional)
            <input value={preferredName} onChange={event => setPreferredName(event.target.value)} className="ml-2 rounded-lg border border-slate-200 px-3 py-2" />
          </label>
          <button type="button" onClick={() => {
            const key = derivePreferredShiftKey(preferredName, preferredPeriod);
            if (!key) { setPreferredError('Use a name starting with a letter and containing only letters, numbers, spaces, or hyphens.'); return; }
            if (entitlements[key] !== undefined) { setPreferredError('This preferred shift balance is already on the contract.'); return; }
            setEntitlements({ ...entitlements, [key]: 0 });
            setPreferredName('');
            setPreferredError('');
          }} className="rounded-lg bg-blue-700 px-4 py-2 text-xs font-bold text-white">Add credits</button>
        </div>
        {preferredError && <p role="alert" className="text-xs text-red-700">{preferredError}</p>}
      </div>
    </div>
  );
}

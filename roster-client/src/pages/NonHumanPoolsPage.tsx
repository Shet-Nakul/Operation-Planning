import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CreatePool } from '../components/non-human-pool/CreatePool';
import { PoolDashboard } from '../components/non-human-pool/PoolDashboard';
import { PoolDetails } from '../components/non-human-pool/PoolDetails';
import { useAppStore } from '../context/AppStoreContext';
import { getRenewablePools, type RenewablePool } from '../services/api-resource-status';

type View = { name: 'dashboard' } | { name: 'create' } | { name: 'details'; poolId: string };

export default function NonHumanPoolsPage() {
  const { activeOrgId } = useAppStore();
  const [view, setView] = useState<View>({ name: 'dashboard' });
  const [pools, setPools] = useState<RenewablePool[] | null>(null);
  const [error, setError] = useState('');
  const request = useRef(0);

  const load = useCallback(async () => {
    const current = ++request.current;
    setError('');
    try {
      const rows = await getRenewablePools(activeOrgId);
      if (!Array.isArray(rows)) throw new Error('Invalid pool list response');
      if (current === request.current) setPools(rows);
    } catch (reason) {
      if (current === request.current) setError(reason instanceof Error ? reason.message : 'Unknown error');
    }
  }, [activeOrgId]);
  useEffect(() => {
    void load();
    return () => { request.current++; };
  }, [load]);

  const existingUnitIds = useMemo(() => pools?.flatMap(pool => pool.resources) ?? null, [pools]);
  const retry = () => void load();
  const showDashboard = () => { setView({ name: 'dashboard' }); void load(); };

  if (view.name === 'create') return <CreatePool existingUnitIds={existingUnitIds} loadError={error} onRetry={retry} onCancel={showDashboard} onCreated={poolId => { setView({ name: 'details', poolId }); void load(); }} />;
  if (view.name === 'details') return <PoolDetails poolId={view.poolId} existingUnitIds={existingUnitIds ?? []} onBack={showDashboard} onUnitsChanged={retry} />;
  return <PoolDashboard pools={pools} error={error} onRetry={retry} onCreate={() => setView({ name: 'create' })} onSelect={poolId => setView({ name: 'details', poolId })} />;
}

import { useEffect, useState } from 'react';
import { ArrowUpRight, Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { FitnessDay } from '../../../shared/channels';
import { cleanIpcError } from '../../../shared/format';
import { Bar } from '../fitness/FitnessPage';
import { today } from '../fitness/useFitness';
import { useToast } from '../Toast';

const api = window.dashboardApi;
const round = (n: number) => Math.round(n);

/** Fitness today: calories, protein and water against the targets, with + Glass; Open goes to the tab. */
export function FitnessWidget({ onOpenFitness }: { onOpenFitness: () => void }) {
  const toast = useToast();
  const [data, setData] = useState<FitnessDay | null>(null);
  useEffect(() => {
    const load = () => void api.fitnessDay(today()).then(setData);
    load();
    const off = api.onFitnessChanged(load);
    window.addEventListener('focus', load);
    return () => {
      off();
      window.removeEventListener('focus', load);
    };
  }, []);

  if (!data) return null;
  const t = data.targets;
  if (!t)
    return (
      <div className="flex h-full flex-col gap-2 text-xs text-muted-foreground" data-testid="fitness-widget">
        <p>Set up your profile to see today against your targets.</p>
        <Button size="sm" variant="outline" className="mt-auto" onClick={onOpenFitness}>
          Open Fitness
        </Button>
      </div>
    );

  return (
    <div className="flex h-full flex-col gap-2.5 text-xs" data-testid="fitness-widget">
      <Row label="Calories" value={`≈ ${round(data.totals.kcal)} / ${t.kcal}`}>
        <Bar value={data.totals.kcal} target={t.kcal} />
      </Row>
      <Row label="Protein (g)" value={`≈ ${round(data.totals.protein)} / ${t.protein}`}>
        <Bar value={data.totals.protein} target={t.protein} overIsGood />
      </Row>
      <Row label="Water (L)" value={`${+(data.waterMl / 1000).toFixed(2)} / ${+(t.waterMl / 1000).toFixed(2)}`}>
        <Bar value={data.waterMl} target={t.waterMl} overIsGood />
      </Row>
      <div className="mt-auto flex min-w-0 gap-1.5">
        <Button size="sm" variant="outline" className="min-w-0 flex-1" onClick={() => api.fitnessAddWater().catch((e) => toast(cleanIpcError(e)))}>
          <Plus className="h-3.5 w-3.5" />
          Glass
        </Button>
        <Button size="sm" variant="ghost" className="px-2" aria-label="Open Fitness" title="Open Fitness" onClick={onOpenFitness}>
          <ArrowUpRight className="h-4 w-4" />
        </Button>
      </div>
    </div>
  );
}

function Row({ label, value, children }: { label: string; value: string; children: React.ReactNode }) {
  return (
    <div>
      <div className="flex items-baseline justify-between gap-2">
        <span className="truncate text-muted-foreground">{label}</span>
        <span className="whitespace-nowrap font-medium tabular-nums">{value}</span>
      </div>
      {children}
    </div>
  );
}

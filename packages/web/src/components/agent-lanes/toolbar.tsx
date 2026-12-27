import { Layers, Maximize2, Minimize2, Minus, Plus } from 'lucide-react';
import { useId, useMemo } from 'react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverTitle,
  PopoverTrigger,
} from '@/components/ui/popover';
import { LAYER_MARKS } from './finding-marks';
import { Help } from './help';
import { type LayerId, layers } from './layers';
import type { LaneModelData } from './model';

export type ToolbarProps = {
  model: LaneModelData;
  visibleLayers: readonly LayerId[];
  fullscreen: boolean;
  onLayer: (id: LayerId) => void;
  onZoom: (factor: number) => void;
  onFit: () => void;
  onFullscreen: () => void;
};

export function formatCount(count: number, noun: string) {
  return `${count.toLocaleString('en-US')} ${noun}${count === 1 ? '' : 's'}`;
}

function LayersMenu({
  model,
  visibleLayers,
  onLayer,
}: Pick<ToolbarProps, 'model' | 'visibleLayers' | 'onLayer'>) {
  const id = useId();
  const rows = useMemo(
    () => layers.map((layer) => ({ ...layer, summary: layer.value(model) })),
    [model],
  );
  return (
    <Popover>
      <PopoverTrigger render={<Button size="sm" variant="outline" />}>
        <Layers aria-hidden="true" /> Layers
      </PopoverTrigger>
      <PopoverContent className="w-75" align="end">
        <div>
          <PopoverTitle>Layers</PopoverTitle>
          <PopoverDescription className="text-xs">
            What happened, without judging it
          </PopoverDescription>
        </div>
        {rows.map((layer) => (
          <label
            key={layer.id}
            htmlFor={`${id}-${layer.id}`}
            className="flex items-center gap-2 text-xs"
          >
            <Checkbox
              id={`${id}-${layer.id}`}
              checked={visibleLayers.includes(layer.id)}
              onCheckedChange={() => onLayer(layer.id)}
            />
            {LAYER_MARKS[layer.id]}
            {layer.name}{' '}
            <span className="ml-auto font-mono text-muted-foreground tabular-nums">
              {layer.summary}
            </span>
          </label>
        ))}
      </PopoverContent>
    </Popover>
  );
}

export function Toolbar({
  model,
  visibleLayers,
  fullscreen,
  onLayer,
  onZoom,
  onFit,
  onFullscreen,
}: ToolbarProps) {
  const summary = useMemo(() => {
    const models = new Set(model.cols.flatMap((col) => (col.model ? [col.model] : [])));
    return [
      ...(model.turns.length > 0 ? [formatCount(model.turns.length, 'turn')] : []),
      formatCount(model.callCount, 'call'),
      formatCount(model.agents.length, 'agent'),
      formatCount(models.size, 'model'),
    ].join(' · ');
  }, [model]);
  return (
    <div className="@container">
      <div className="flex flex-wrap items-center gap-2 p-2 text-xs">
        <h2 className="px-1 font-semibold text-sm">Execution</h2>
        <p className="mr-auto truncate text-muted-foreground" title={summary}>
          {summary}
        </p>
        {!fullscreen ? (
          <p className="@max-5xl:hidden text-muted-foreground">
            Ctrl/⌘ + scroll to zoom · drag to pan
          </p>
        ) : null}
        <Help />
        <LayersMenu model={model} visibleLayers={visibleLayers} onLayer={onLayer} />
        <fieldset aria-label="Zoom" className="flex items-center">
          <Button size="icon-sm" variant="ghost" aria-label="Zoom out" onClick={() => onZoom(0.8)}>
            <Minus />
          </Button>
          <Button size="sm" variant="ghost" onClick={onFit}>
            Fit
          </Button>
          <Button size="icon-sm" variant="ghost" aria-label="Zoom in" onClick={() => onZoom(1.25)}>
            <Plus />
          </Button>
        </fieldset>
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label={fullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
          onClick={onFullscreen}
        >
          {fullscreen ? <Minimize2 /> : <Maximize2 />}
        </Button>
      </div>
    </div>
  );
}

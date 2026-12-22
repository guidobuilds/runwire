import { RefreshCwIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

export function Panel({ className, children }: { className?: string; children: ReactNode }) {
  return <section className={cn('rounded-xl border bg-card p-6', className)}>{children}</section>;
}

export function PanelError({ title, onRetry }: { title: string; onRetry: () => void }) {
  return (
    <div
      className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card p-6 text-sm"
      role="alert"
    >
      <div>
        <p className="font-medium">{title}</p>
        <p className="text-muted-foreground">The rest of this page is up to date.</p>
      </div>
      <Button onClick={onRetry} size="sm" type="button" variant="outline">
        <RefreshCwIcon data-icon="inline-start" />
        Try again
      </Button>
    </div>
  );
}

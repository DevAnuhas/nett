import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { StateGlyph } from '@/components/nett/state-glyph';

export function ImportProblem({ title, message }: { title: string; message: string }) {
  return (
    <Alert role="alert" className="gap-x-3 rounded-lg border-destructive/35 bg-attention-tint p-4">
      <StateGlyph kind="unverified" size={20} className="text-attention" />
      <AlertTitle className="text-base font-semibold text-attention">{title}</AlertTitle>
      <AlertDescription className="text-muted-foreground">{message}</AlertDescription>
    </Alert>
  );
}

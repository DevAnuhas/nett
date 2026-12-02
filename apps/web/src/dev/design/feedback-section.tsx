import { EmptyState } from '@/components/nett/empty-state';
import { ErrorState } from '@/components/nett/error-state';
import { LoadingRegion } from '@/components/nett/loading-region';
import { OfflineNotice } from '@/components/nett/offline-notice';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import { Skeleton } from '@/components/ui/skeleton';
import { uiError } from '@/lib/ui-error';
import { DesignSection } from './design-section';
import { Specimen } from './specimen';

const NOT_READY = uiError('not_implemented');
const FAILED = uiError('unexpected');
const IMPORT_ACTION = <Button>Import a statement</Button>;
export function FeedbackSection() {
  return (
    <DesignSection
      id="feedback"
      title="Loading, empty, error, offline"
      note="Skeletons take the shape of what is coming. Empty states say what will appear and what to do. Errors say what happened in plain words and offer the one useful next step."
    >
      <div className="grid gap-6 lg:grid-cols-2">
        <Specimen label="Skeleton (an account row)" className="[&>div]:w-full">
          <LoadingRegion label="Loading accounts" className="w-full rounded-lg border bg-card p-4">
            <div className="flex items-center gap-4">
              <div className="flex flex-1 flex-col gap-2">
                <Skeleton className="h-4 w-36" />
                <Skeleton className="h-3 w-24" />
                <Skeleton className="mt-1 h-6 w-32 rounded-full" />
              </div>
              <Skeleton className="h-5 w-28" />
            </div>
          </LoadingRegion>
        </Specimen>
        <Specimen
          label="Progress: known length, then unknown"
          className="[&>div]:w-full [&>div]:flex-col [&>div]:items-stretch"
        >
          <Progress value={64} aria-label="Uploading" />
          <Progress aria-label="Checking the statement" />
        </Specimen>
        <Specimen label="Empty, nothing to do" className="[&>div]:w-full">
          <EmptyState title="Nothing to ask" tone="done">
            Every transaction is filed. New questions appear here when an SMS or statement needs you.
          </EmptyState>
        </Specimen>
        <Specimen label="Empty, first run" className="[&>div]:w-full">
          <EmptyState title="No accounts yet" actions={IMPORT_ACTION}>
            Import a bank statement and nett sets up the account and verifies it to the cent.
          </EmptyState>
        </Specimen>
        <Specimen label="Not built yet (calm)" className="[&>div]:w-full">
          <ErrorState error={NOT_READY} compact />
        </Specimen>
        <Specimen label="Failed, can retry" className="[&>div]:w-full">
          <ErrorState error={FAILED} compact />
        </Specimen>
        <Specimen label="Offline" className="[&>div]:w-full">
          <OfflineNotice />
        </Specimen>
      </div>
    </DesignSection>
  );
}

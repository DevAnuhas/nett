import { LoadingRegion } from '@/components/nett/loading-region';
import { Skeleton } from '@/components/ui/skeleton';

interface SectionSkeletonProps {
  label: string;
  rows?: number;
}

/** A section heading and rows shaped like the list that is loading. */
export function SectionSkeleton({ label, rows = 3 }: SectionSkeletonProps) {
  return (
    <LoadingRegion label={label}>
      <Skeleton className="mb-4 h-5 w-28" />
      <div className="flex flex-col divide-y rounded-lg border bg-card">
        {Array.from({ length: rows }, (_, i) => (
          <div key={i} className="flex items-center gap-4 px-4 py-4">
            <div className="flex flex-1 flex-col gap-2">
              <Skeleton className="h-4 w-36" />
              <Skeleton className="h-3 w-24" />
            </div>
            <Skeleton className="h-5 w-24" />
          </div>
        ))}
      </div>
    </LoadingRegion>
  );
}

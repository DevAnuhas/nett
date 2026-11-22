import { LoadingRegion } from '@/components/nett/loading-region';
import { Skeleton } from '@/components/ui/skeleton';

export function HeroSkeleton() {
  return (
    <LoadingRegion label="Loading safe to spend" className="pt-2 pb-2 lg:pt-0">
      <Skeleton className="h-5 w-40" />
      <Skeleton className="mt-3 h-12 w-60 rounded-md" />
      <Skeleton className="mt-4 h-4 w-72 max-w-full" />
    </LoadingRegion>
  );
}

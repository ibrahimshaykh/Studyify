import { Skeleton } from "@/components/ui/skeleton";
import { TentacleLoader } from "@/components/ui/tentacle-loader";

/**
 * Instant route-transition feedback for every dashboard page: Next.js shows
 * this the moment a nav link is clicked (including while the target route is
 * still compiling in dev), so the sidebar highlight flips immediately and
 * the click always feels instant. The tentacle loader carries the brand
 * moment; the faint skeleton blocks behind it hold the incoming page's
 * shape so content doesn't shove the layout around when it arrives.
 */
export default function DashboardLoading() {
  return (
    <div className="relative flex flex-col gap-6">
      <Skeleton className="h-8 w-44" />
      <div className="relative">
        <Skeleton className="h-36 w-full" />
        <div className="absolute inset-0 flex items-center justify-center">
          <TentacleLoader label="Loading" />
        </div>
      </div>
      <div className="flex flex-col gap-3 opacity-60">
        <Skeleton className="h-20 w-full" />
        <Skeleton className="h-20 w-full" />
        <Skeleton className="h-20 w-2/3" />
      </div>
    </div>
  );
}

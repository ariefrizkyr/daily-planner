import { Suspense } from "react";
import { BoardSkeleton } from "@/components/planner/planner-app";
import { PlannerGate } from "./planner-gate";

// Static shell; the session check streams in behind the Suspense boundary.
export default function Home() {
  return (
    <Suspense fallback={<BoardSkeleton />}>
      <PlannerGate />
    </Suspense>
  );
}

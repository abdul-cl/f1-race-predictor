import { useQuery } from "@tanstack/react-query";

import type { Track } from "./geometry";

/** Circuit outlines traced from real laps (loaded on demand, ~110 KB). */
export function useTracks() {
  return useQuery({
    queryKey: ["tracks"],
    queryFn: async () => (await import("../../data/tracks.json")).default as unknown as Record<string, Track>,
    staleTime: Infinity,
  });
}

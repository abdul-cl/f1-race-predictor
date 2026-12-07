import { keepPreviousData, useMutation, useQuery } from "@tanstack/react-query";

import { api, type Championship, type DriversResponse, type GridLabOptions, type ModelReport, type Overview, type QualiPrediction, type RacePrediction, type Season, type SeasonsInfo, type SimOptions, type SimRequest, type SimResult, type DriverDetail, type SeasonStory } from "./api";

export const useOverview = () => useQuery({ queryKey: ["overview"], queryFn: () => api.get<Overview>("/api/overview") });

export const useSeasons = () =>
  useQuery({ queryKey: ["seasons"], queryFn: () => api.get<SeasonsInfo>("/api/seasons"), staleTime: 10 * 60_000 });

export const useSeason = (season: number | undefined) =>
  useQuery({
    queryKey: ["season", season],
    queryFn: () => api.get<Season>(`/api/season/${season}`),
    enabled: !!season,
    placeholderData: keepPreviousData,
  });

export const useRace = (season?: number, round?: number) =>
  useQuery({
    queryKey: ["race", season, round],
    queryFn: () => api.get<RacePrediction>(`/api/race/${season}/${round}`),
    enabled: !!season && !!round,
    placeholderData: keepPreviousData,
  });

export const useQuali = (season?: number, round?: number) =>
  useQuery({
    queryKey: ["quali", season, round],
    queryFn: () => api.get<QualiPrediction>(`/api/quali/${season}/${round}`),
    enabled: !!season && !!round,
    placeholderData: keepPreviousData,
  });

export const useChampionship = (season?: number) =>
  useQuery({
    queryKey: ["championship", season],
    queryFn: () => api.get<Championship>(`/api/championship/${season}`),
    enabled: !!season,
    placeholderData: keepPreviousData,
  });

export const useSimOptions = (season?: number) =>
  useQuery({
    queryKey: ["sim-options", season],
    queryFn: () => api.get<SimOptions>(`/api/simulate/options/${season}`),
    enabled: !!season,
    placeholderData: keepPreviousData,
  });

export const useSimulate = () => useMutation({ mutationFn: (body: SimRequest) => api.post<SimResult>("/api/simulate", body) });

export const useGridLabOptions = () =>
  useQuery({ queryKey: ["grid-lab-options"], queryFn: () => api.get<GridLabOptions>("/api/grid-lab/options") });

export const useModelReport = () =>
  useQuery({ queryKey: ["model"], queryFn: () => api.get<ModelReport>("/api/model"), staleTime: 30 * 60_000 });

export const useDriver = (season?: number, driverId?: string) =>
  useQuery({
    queryKey: ["driver", season, driverId],
    queryFn: () => api.get<DriverDetail>(`/api/driver/${season}/${driverId}`),
    enabled: !!season && !!driverId,
  });

export const useSeasonStory = (season?: number) =>
  useQuery({
    queryKey: ["season-story", season],
    queryFn: () => api.get<SeasonStory>(`/api/season-story/${season}`),
    enabled: !!season,
    staleTime: 30 * 60_000,
  });

export const useDrivers = (season?: number) =>
  useQuery({
    queryKey: ["drivers", season],
    queryFn: () => api.get<DriversResponse>(`/api/drivers/${season}`),
    enabled: !!season,
    placeholderData: keepPreviousData,
  });

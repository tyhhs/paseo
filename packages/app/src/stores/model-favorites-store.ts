import AsyncStorage from "@react-native-async-storage/async-storage";
import { create } from "zustand";
import { persist } from "zustand/middleware";
import { z } from "zod";
import { createValidatedPersistStorage } from "@/storage/validated-persist-storage";

export const MAX_MODEL_FAVORITES = 5;
const favorite = z.object({
  provider: z.string(),
  modelId: z.string(),
  providerLabel: z.string(),
  modelLabel: z.string(),
});
export type ModelFavorite = z.infer<typeof favorite>;

interface State {
  favorites: ModelFavorite[];
  toggle(model: ModelFavorite): void;
  remove(provider: string, modelIds: readonly string[]): void;
}

export const useModelFavorites = create<State>()(
  persist(
    (set) => ({
      favorites: [],
      toggle: ({ provider, modelId, providerLabel, modelLabel }) =>
        set((state) => {
          const remaining = state.favorites.filter(
            (entry) => entry.provider !== provider || entry.modelId !== modelId,
          );
          if (remaining.length < state.favorites.length) return { favorites: remaining };
          if (remaining.length >= MAX_MODEL_FAVORITES) return state;
          return { favorites: [...remaining, { provider, modelId, providerLabel, modelLabel }] };
        }),
      remove: (provider, modelIds) =>
        set((state) => {
          if (!modelIds.length) return state;
          const ids = new Set(modelIds);
          const remaining = state.favorites.filter(
            (entry) => entry.provider !== provider || !ids.has(entry.modelId),
          );
          return remaining.length === state.favorites.length ? state : { favorites: remaining };
        }),
    }),
    {
      name: "model-picker-favorites",
      storage: createValidatedPersistStorage(
        AsyncStorage,
        z.object({ favorites: z.array(favorite).max(MAX_MODEL_FAVORITES) }),
      ),
      partialize: ({ favorites }) => ({ favorites }),
    },
  ),
);

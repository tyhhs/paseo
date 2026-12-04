import AsyncStorage from "@react-native-async-storage/async-storage";
import { create } from "zustand";
import { persist } from "zustand/middleware";
import { z } from "zod";
import { createValidatedPersistStorage } from "@/storage/validated-persist-storage";

interface State {
  hiddenModels: string[];
  toggle: (key: string) => void;
}

export const useModelVisibility = create<State>()(
  persist(
    (set) => ({
      hiddenModels: [],
      toggle: (key) =>
        set(({ hiddenModels }) => ({
          hiddenModels: hiddenModels.includes(key)
            ? hiddenModels.filter((model) => model !== key)
            : [...hiddenModels, key],
        })),
    }),
    {
      name: "model-picker-visibility",
      storage: createValidatedPersistStorage(
        AsyncStorage,
        z.object({ hiddenModels: z.array(z.string()) }),
      ),
      partialize: ({ hiddenModels }) => ({ hiddenModels }),
    },
  ),
);

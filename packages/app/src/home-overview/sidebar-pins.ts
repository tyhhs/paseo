import AsyncStorage from "@react-native-async-storage/async-storage";
import { create } from "zustand";
import { persist } from "zustand/middleware";
import { z } from "zod";
import { favoriteKey } from "@/hosts/shared-favorites";
import { createValidatedPersistStorage } from "@/storage/validated-persist-storage";

export const useRecentPins = create<{
  keys: string[];
  toggle(key: string): void;
}>()(
  persist(
    (set) => ({
      keys: [],
      toggle: (key) =>
        set(({ keys }) => ({
          keys: keys.includes(key) ? keys.filter((item) => item !== key) : [...keys, key],
        })),
    }),
    {
      name: "recent-session-pins",
      storage: createValidatedPersistStorage(AsyncStorage, z.object({ keys: z.array(z.string()) })),
      partialize: ({ keys }) => ({ keys }),
    },
  ),
);

export function useRecentPin(serverId: string, agentId?: string) {
  const key = agentId && favoriteKey({ serverId, agentId });
  return useRecentPins((state) => !!key && state.keys.includes(key));
}

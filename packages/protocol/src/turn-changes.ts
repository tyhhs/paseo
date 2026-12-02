// Versioned timeline payload, persisted alongside the turn's ordinary messages.
export const TURN_CHANGES_TIMELINE = {
  pluginId: "paseo",
  kind: "turn-changes",
  version: 1,
} as const;

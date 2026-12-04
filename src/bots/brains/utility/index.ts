import type { BrainModule } from "../../types.ts";
import { UtilityBrain } from "./brain.ts";

export const utility: BrainModule = {
  id: "utility",
  name: "Utility AI",
  description: "Scores its options (targets, shots, and positions) and takes the best, avoiding opponents' lines of fire.",
  usesPersonality: true,
  create: () => new UtilityBrain()
};

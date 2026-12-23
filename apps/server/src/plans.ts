import type { DailyAllowance, ModelInfo } from "@interview-assistance/llm";

export type PlanId = "free" | "pro";

export interface Plan {
  label: string;
  allows(model: ModelInfo): boolean;
  daily: DailyAllowance;
}

// Groq's models cost nothing to serve; OpenAI's and Claude's do, so they need Pro. Plans are set with `npm run admin -- plan`.
export const PLANS: Record<PlanId, Plan> = {
  free: {
    label: "Free",
    allows: (model) => model.provider === "groq",
    daily: { answers: 100, recaps: 5, sttMinutes: 120 },
  },
  pro: {
    label: "Pro",
    allows: () => true,
    daily: { answers: 1000, recaps: 50, sttMinutes: 600 },
  },
};

export const isPlanId = (value: string): value is PlanId => Object.hasOwn(PLANS, value);

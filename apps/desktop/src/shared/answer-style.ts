// How spoken answers are shaped. Picked before a call (the bar above the transcript, Settings or an interview
// profile) and kept for the whole session, so every request's prompt keeps the same cacheable start.

export type AnswerStyle = "adaptive" | "standard" | "concise" | "detailed" | "star" | "points";

export const ANSWER_STYLES: { id: AnswerStyle; label: string; about: string }[] = [
  {
    id: "adaptive",
    label: "Adaptive",
    about: "Fits each question: STAR for your experience, code for coding, a short answer with bullets for the rest.",
  },
  { id: "standard", label: "Standard", about: "A short answer, then up to four bullets." },
  { id: "concise", label: "Concise", about: "Two or three sentences, no bullets." },
  { id: "detailed", label: "Detailed", about: "The answer, then reasoning, trade-offs and an example." },
  { id: "star", label: "STAR", about: "Situation, Task, Action, Result for questions about your experience." },
  { id: "points", label: "Talking points", about: "Short points to put into your own words." },
];

export const isAnswerStyle = (value: unknown): value is AnswerStyle => ANSWER_STYLES.some((style) => style.id === value);

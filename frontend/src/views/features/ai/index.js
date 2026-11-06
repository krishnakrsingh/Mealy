/**
 * The AI feature area.
 *
 * Every screen of this area is exported from here, so the application router
 * only needs one import:
 *
 *   import { AiAssistantPage } from "./views/features/ai";
 *
 * The `ai-report` entry of the frontend report catalogue lives here as well
 * (`AI_REPORT_CATALOG_ENTRY`) because the shared catalogue is owned by the
 * analytics area — the entry is spliced in by whoever owns that file.
 */

import { IconSparkles } from "@tabler/icons-react";

export { default as AiAssistantPage } from "./AiAssistantPage";
export { default as AiReportPage } from "./AiReportPage";
export { default as AiImportPage } from "./AiImportPage";
export { default as AiRecipeImportPage } from "./AiRecipeImportPage";
export { default as AiProposalsPage } from "./AiProposalsPage";
export { default as AiUsagePage } from "./AiUsagePage";
export { default as AiWarningsPage } from "./AiWarningsPage";

export { default as useVoiceNavigation } from "./useVoiceNavigation";
export {
  VOICE_INTENTS,
  VOICE_CONFIDENCE_THRESHOLD,
  matchVoiceIntent,
  normalisePhrase,
  scorePhrase,
  isVoiceSupported,
} from "./voiceNavigation";

/**
 * The catalogue entry of the AI report.
 *
 * The `status` is "ai" — the screen is not a standard report, it asks a
 * question first. The report screen is registered next to the other feature
 * screens of the reports area.
 */
export const AI_REPORT_CATALOG_ENTRY = {
  id: "ai-report",
  title: "AI Report",
  category: "Sales",
  description:
    "Ask a question in plain language and get a full report with tables and charts.",
  icon: IconSparkles,
  status: "ai",
  priority: "High",
};

/**
 * The routes of the AI screens, relative to `/dashboard`.
 */
export const AI_ROUTES = {
  assistant: "ai/assistant",
  report: "ai/report",
  import: "ai/import",
  recipeImport: "ai/recipe-import",
  proposals: "ai/proposals",
  usage: "ai/usage",
  warnings: "ai/warnings",
};

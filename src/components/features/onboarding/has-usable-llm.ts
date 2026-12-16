import { isSubscriptionLlmConfig } from "#/constants/llm-subscription";
import type { Settings } from "#/types/settings";

/** The backend's settings hold a model and a way to authenticate to it. */
export function hasUsableLlm(settings: Settings | undefined): boolean {
  const llm = settings?.agent_settings?.llm as
    Record<string, unknown> | undefined;
  const hasModel =
    typeof llm?.model === "string" && llm.model.trim().length > 0;
  const hasAuth =
    settings?.llm_api_key_set === true || isSubscriptionLlmConfig(llm);
  return hasModel && hasAuth;
}

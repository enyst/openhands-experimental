import { useTranslation } from "react-i18next";
import { I18nKey } from "#/i18n/declaration";
import { NavigationLink } from "#/components/shared/navigation-link";
import {
  projectIdKey,
  type ProjectConversationUsage,
  type ProjectUsageSnapshot,
} from "#/api/projects-service/projects-service.api";
import {
  isUnsupportedProjectUsage,
  useProjectConversations,
  useProjectUsage,
} from "#/hooks/query/use-projects";
import type { UsageBreakdownEntry } from "#/api/conversation-service/agent-server-conversation-service.types";
import { formatUsageCost, isUnpricedUsage } from "#/utils/conversation-metrics";
import { ModelBreakdown } from "./model-breakdown";

const tokensOf = (snapshot: ProjectUsageSnapshot | null) => ({
  input: snapshot?.accumulated_token_usage?.prompt_tokens ?? 0,
  output: snapshot?.accumulated_token_usage?.completion_tokens ?? 0,
});

/** Dollars as on every Usage card; another currency by its code. */
const withCurrency = (dollars: string, currency: string | null | undefined) =>
  !isForeign(currency) || !dollars.includes("$")
    ? dollars
    : `${dollars.replace("$", "")} ${currency}`;

const costText = (snapshot: ProjectUsageSnapshot | null) => {
  const { input, output } = tokensOf(snapshot);
  return withCurrency(
    formatUsageCost(snapshot?.accumulated_cost ?? 0, input + output),
    snapshot?.currency,
  );
};

const isForeign = (currency: string | null | undefined) =>
  !!currency && currency !== "USD";

const breakdownEntry = (model: ProjectUsageSnapshot): UsageBreakdownEntry => ({
  modelName: isForeign(model.currency)
    ? `${model.model_name ?? ""} (${model.currency})`
    : (model.model_name ?? ""),
  accumulatedCost: model.accumulated_cost ?? 0,
  usage: {
    prompt_tokens: model.accumulated_token_usage?.prompt_tokens ?? 0,
    completion_tokens: model.accumulated_token_usage?.completion_tokens ?? 0,
    cache_read_tokens: model.accumulated_token_usage?.cache_read_tokens ?? 0,
    cache_write_tokens: model.accumulated_token_usage?.cache_write_tokens ?? 0,
  },
});

function ConversationUsageRow({
  row,
  resolved,
}: {
  row: ProjectConversationUsage;
  resolved: boolean;
}) {
  const { t } = useTranslation("openhands");
  const id = projectIdKey(row.conversation_id);
  const { input, output } = tokensOf(row.usage);
  const title = row.coordinator
    ? t(I18nKey.PROJECTS$COORDINATOR)
    : row.title || id;
  return (
    <li>
      <NavigationLink
        to={`/conversations/${id}`}
        data-testid="project-usage-conversation"
        className="-mx-2 flex flex-col gap-0.5 rounded-md px-2 py-1.5 hover:bg-contrast/5"
      >
        <span className="flex items-baseline gap-2">
          <span className="min-w-0 flex-1 truncate text-sm text-foreground">
            {title}
          </span>
          <span className="shrink-0 text-sm tabular-nums">
            {row.usage ? costText(row.usage) : "—"}
          </span>
        </span>
        <span className="text-xs text-muted">
          {row.usage
            ? `${t(I18nKey.CONVERSATION$INPUT)} ${input.toLocaleString()} · ${t(I18nKey.CONVERSATION$OUTPUT)} ${output.toLocaleString()}`
            : t(I18nKey.PROJECT_USAGE$UNREADABLE)}
          {resolved ? ` · ${t(I18nKey.PROJECT_USAGE$RESOLVED)}` : null}
        </span>
      </NavigationLink>
    </li>
  );
}

/**
 * The project's spend on its coordinator's Usage tab: the total over every
 * member conversation, resolved and archived ones included, then a row per
 * conversation, each linking to it.
 */
export function ProjectUsageCard({ projectId }: { projectId: string }) {
  const { t } = useTranslation("openhands");
  const { data: usage, error } = useProjectUsage(projectId);
  const { data: board } = useProjectConversations(projectId);

  // A server older than the route: the tab stays the coordinator's own.
  if (isUnsupportedProjectUsage(error)) return null;
  if (error) {
    return (
      <p className="text-sm text-danger" data-testid="project-usage-error">
        {t(I18nKey.PROJECT_USAGE$LOAD_FAILED)}
      </p>
    );
  }
  if (!usage) return null;

  const resolved = new Set(
    (board?.conversations ?? [])
      .filter((conversation) => conversation.attention === "resolved")
      .map((conversation) => projectIdKey(conversation.conversation_id)),
  );
  const { input, output } = tokensOf(usage.total);
  const readable = usage.conversations.filter((row) => row.usage !== null);
  const unpriced = usage.models.some((model) => {
    const tokens = tokensOf(model);
    return isUnpricedUsage(
      model.accumulated_cost ?? 0,
      tokens.input + tokens.output,
    );
  });
  // Costs in different currencies are never added up: show each one.
  const mixed = usage.total.currency === null && usage.by_currency.length > 1;
  const pricedCost = mixed
    ? usage.by_currency.reduce(
        (sum, part) => sum + (part.accumulated_cost ?? 0),
        0,
      )
    : (usage.total.accumulated_cost ?? 0);
  const currencyOf = new Map(
    usage.models.map((model) => [
      breakdownEntry(model).modelName,
      model.currency,
    ]),
  );
  const formatModelCost = (entry: UsageBreakdownEntry) =>
    withCurrency(
      formatUsageCost(
        entry.accumulatedCost,
        entry.usage.prompt_tokens + entry.usage.completion_tokens,
      ),
      currencyOf.get(entry.modelName),
    );
  // Unknown when nothing could be read; a lower bound when some usage is
  // missing or has no price; otherwise the measured total, zero included.
  let headline = mixed
    ? usage.by_currency.map(costText).join(" + ")
    : costText(usage.total);
  if (readable.length === 0) headline = "—";
  else if ((!usage.complete || unpriced) && pricedCost > 0) {
    headline = t(I18nKey.PROJECT_USAGE$AT_LEAST, { cost: headline });
  }

  return (
    <section
      data-testid="project-usage"
      className="rounded-md border border-border bg-surface-raised p-3"
    >
      <div className="grid gap-3">
        <div className="flex items-baseline justify-between gap-2">
          <span className="text-lg font-semibold">
            {t(I18nKey.PROJECT_USAGE$TITLE)}
          </span>
          <span
            className="text-lg font-semibold tabular-nums"
            data-testid="project-usage-total"
          >
            {headline}
          </span>
        </div>
        <span className="-mt-2 text-xs text-muted">
          {t(I18nKey.CONVERSATION$INPUT)} {input.toLocaleString()} ·{" "}
          {t(I18nKey.CONVERSATION$OUTPUT)} {output.toLocaleString()}
        </span>
        <div className="border-t border-divider pt-2">
          <span className="text-sm text-muted">
            {t(I18nKey.PROJECT_USAGE$BY_CONVERSATION)}
          </span>
          <ul className="mt-1">
            {usage.conversations.map((row) => (
              <ConversationUsageRow
                key={row.conversation_id}
                row={row}
                resolved={resolved.has(projectIdKey(row.conversation_id))}
              />
            ))}
          </ul>
        </div>
        <ModelBreakdown
          entries={usage.models.map(breakdownEntry)}
          formatCost={formatModelCost}
        />
        {!usage.complete && (
          <span
            className="text-xs text-muted"
            data-testid="project-usage-incomplete"
          >
            {t(I18nKey.PROJECT_USAGE$INCOMPLETE)}
          </span>
        )}
        {unpriced && (
          <span
            className="text-xs text-muted"
            data-testid="project-usage-unpriced"
          >
            {t(I18nKey.CONVERSATION$NO_COST_DATA)}
          </span>
        )}
        <span className="text-xs text-muted">
          {t(I18nKey.CONVERSATION$COST_ESTIMATE_NOTE)}
        </span>
        {usage.complete && (
          <span className="text-xs text-muted">
            {t(I18nKey.PROJECT_USAGE$NOTE)}
          </span>
        )}
      </div>
    </section>
  );
}

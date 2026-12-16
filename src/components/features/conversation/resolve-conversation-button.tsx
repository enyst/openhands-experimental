import { CircleCheck, RotateCcw } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { ResolveConversationCommand } from "#/hooks/mutation/use-resolve-project-conversation";
import { I18nKey } from "#/i18n/declaration";

/**
 * Resolve beside a project worker's title, or Reopen once it is resolved.
 * One tap, no menu, so it works the same with touch and a pointer.
 */
export function ResolveConversationButton({
  command,
}: {
  command: ResolveConversationCommand;
}) {
  const { t } = useTranslation("openhands");
  const Icon = command.resolved ? RotateCcw : CircleCheck;
  const label = t(
    command.resolved ? I18nKey.PROJECTS$REOPEN : I18nKey.PROJECTS$RESOLVE,
  );
  return (
    <button
      type="button"
      data-testid="resolve-conversation-button"
      onClick={command.run}
      disabled={command.isPending}
      aria-label={label}
      title={label}
      className="inline-flex h-6 shrink-0 cursor-pointer items-center gap-1 rounded-md border border-border px-2 text-xs text-foreground hover:bg-interactive-hover disabled:cursor-not-allowed disabled:opacity-50"
    >
      <Icon className="size-3.5" aria-hidden />
      <span className="hidden sm:inline">{label}</span>
    </button>
  );
}

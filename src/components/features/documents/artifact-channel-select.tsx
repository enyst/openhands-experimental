import { useTranslation } from "react-i18next";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { I18nKey } from "#/i18n/declaration";
import DocumentsService from "#/api/projects-service/documents-service.api";
import { useActiveBackend } from "#/contexts/active-backend-context";
import { useChannels } from "#/hooks/query/use-documents";
import { projectsQueryRoot } from "#/hooks/query/use-projects";
import { displayApiErrorToast } from "#/utils/custom-toast-handlers";

/**
 * The channel an artifact is filed in. Write members pick one of the
 * existing channels or none; read members see the name only.
 */
export function ArtifactChannelSelect({
  projectId,
  name,
  channel,
  canWrite,
}: {
  projectId: string;
  name: string;
  channel: string | null | undefined;
  canWrite: boolean;
}) {
  const { t } = useTranslation("openhands");
  const queryClient = useQueryClient();
  const { backend } = useActiveBackend();
  const { data: channels } = useChannels();
  const change = useMutation({
    mutationFn: (value: string | null) =>
      DocumentsService.setChannel(projectId, name, value),
    meta: { disableToast: true },
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: projectsQueryRoot(backend) }),
    onError: (error) =>
      displayApiErrorToast(error, t(I18nKey.DOCUMENTS$CHANNEL_FAILED)),
  });
  const label = t(I18nKey.DOCUMENTS$CHANNEL);
  if (!canWrite) {
    return (
      <span data-testid="artifact-channel" className="text-xs text-muted">
        {label}: {channel ?? t(I18nKey.DOCUMENTS$NO_CHANNEL)}
      </span>
    );
  }
  const names = channels?.map((c) => c.name) ?? [];
  if (channel && !names.includes(channel)) names.push(channel);
  return (
    <label className="flex items-center gap-1.5 text-xs text-muted">
      {label}
      <select
        data-testid="artifact-channel-select"
        className="rounded-md border border-control bg-canvas-base px-1.5 py-0.5 text-xs text-foreground"
        value={channel ?? ""}
        disabled={change.isPending}
        onChange={(event) => change.mutate(event.target.value || null)}
      >
        <option value="">{t(I18nKey.DOCUMENTS$NO_CHANNEL)}</option>
        {names.map((value) => (
          <option key={value} value={value}>
            {value}
          </option>
        ))}
      </select>
    </label>
  );
}

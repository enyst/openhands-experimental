import React from "react";
import { useTranslation } from "react-i18next";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Hash, Plus, Trash2 } from "lucide-react";
import { I18nKey } from "#/i18n/declaration";
import { NavigationLink } from "#/components/shared/navigation-link";
import { ConfirmationModal } from "#/components/shared/modals/confirmation-modal";
import DocumentsService from "#/api/projects-service/documents-service.api";
import { useActiveBackend } from "#/contexts/active-backend-context";
import { useChannels } from "#/hooks/query/use-documents";
import { projectsQueryRoot } from "#/hooks/query/use-projects";
import { useIsReadMember } from "#/hooks/query/use-member-sign-in";
import { useNavigation } from "#/context/navigation-context";
import { CHANNELS_PATH, channelPath } from "#/utils/project-paths";
import { displayApiErrorToast } from "#/utils/custom-toast-handlers";
import { hoverRevealActionClassName } from "#/utils/hover-reveal-classes";
import { cn } from "#/utils/utils";
import {
  SIDEBAR_ICON_BUTTON_CLASS,
  SIDEBAR_ICON_SLOT_CLASS,
  SIDEBAR_ROW_INTERACTIVE_CLASS,
  sidebarNavRowClassName,
} from "./sidebar-layout";

function isOpenChannel(path: string, name: string) {
  // The router accepts trailing slashes and the server trims the channel name.
  const route = path.replace(/\/+$/, "");
  const separator = route.lastIndexOf("/");
  try {
    return (
      decodeURIComponent(route.slice(0, separator)).toLowerCase() ===
        CHANNELS_PATH &&
      decodeURIComponent(route.slice(separator + 1))
        .trim()
        .toLowerCase() === name.toLowerCase()
    );
  } catch {
    return false;
  }
}

function NewChannelInput({ onDone }: { onDone: () => void }) {
  const { t } = useTranslation("openhands");
  const queryClient = useQueryClient();
  const { backend } = useActiveBackend();
  const { navigate } = useNavigation();
  const [name, setName] = React.useState("");
  const create = useMutation({
    mutationFn: (value: string) => DocumentsService.createChannel(value),
    meta: { disableToast: true },
    onSuccess: (channel) => {
      onDone();
      navigate(channelPath(channel.name));
    },
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: projectsQueryRoot(backend) }),
    onError: (error) =>
      displayApiErrorToast(error, t(I18nKey.CHANNELS$CREATE_FAILED)),
  });
  return (
    <form
      className="px-2.5 py-1"
      onSubmit={(event) => {
        event.preventDefault();
        if (name.trim()) create.mutate(name.trim());
      }}
    >
      <input
        // A new channel's name is what the user came to type.
        // eslint-disable-next-line jsx-a11y/no-autofocus
        autoFocus
        data-testid="sidebar-new-channel-input"
        aria-label={t(I18nKey.CHANNELS$NAME_PLACEHOLDER)}
        placeholder={t(I18nKey.CHANNELS$NAME_PLACEHOLDER)}
        maxLength={48}
        disabled={create.isPending}
        value={name}
        onChange={(event) => setName(event.target.value)}
        onBlur={() => {
          if (!name.trim()) onDone();
        }}
        onKeyDown={(event) => {
          if (event.key === "Escape") onDone();
        }}
        className="w-full rounded-md border border-control bg-canvas-base px-2 py-1 text-sm text-foreground placeholder:text-muted focus:outline-none focus:ring-1 focus:ring-primary"
      />
    </form>
  );
}

/**
 * The expanded sidebar's channels, below the projects and shown inside a
 * project too, where agents produce the documents. A channel is only a
 * name that groups files from every project; write members create and
 * delete them.
 */
export function SidebarChannelsSection() {
  const { t } = useTranslation("openhands");
  const queryClient = useQueryClient();
  const { backend } = useActiveBackend();
  const { data: channels, isSuccess } = useChannels();
  const canWrite = !useIsReadMember();
  const [adding, setAdding] = React.useState(false);
  const [deleting, setDeleting] = React.useState<string | null>(null);
  const { navigate, getCurrentPath, currentPath } = useNavigation();
  const remove = useMutation({
    mutationFn: (name: string) => DocumentsService.deleteChannel(name),
    meta: { disableToast: true },
    // Deleting the channel on screen leaves its page with nothing to show.
    onSuccess: (_, name) => {
      const path = getCurrentPath?.() ?? currentPath;
      if (isOpenChannel(path, name)) {
        navigate("/");
      }
    },
    onSettled: () => {
      setDeleting(null);
      queryClient.invalidateQueries({ queryKey: projectsQueryRoot(backend) });
    },
    onError: (error) =>
      displayApiErrorToast(error, t(I18nKey.CHANNELS$DELETE_FAILED)),
  });

  if (!isSuccess) return null;
  if (!channels.length && !canWrite) return null;

  return (
    <section
      data-testid="sidebar-channels"
      aria-labelledby="sidebar-channels-title"
      className="mt-2 flex shrink-0 flex-col pr-2.5"
    >
      <div className="flex min-w-0 items-center gap-1 py-1 pl-2.5 pr-1">
        <span
          id="sidebar-channels-title"
          className="truncate text-sm font-medium text-muted"
        >
          {t(I18nKey.CHANNELS$TITLE)}
        </span>
        {canWrite ? (
          <button
            type="button"
            data-testid="sidebar-new-channel"
            aria-label={t(I18nKey.CHANNELS$NEW)}
            title={t(I18nKey.CHANNELS$NEW)}
            onClick={() => setAdding(true)}
            className={cn(
              SIDEBAR_ICON_BUTTON_CLASS,
              "ml-auto text-muted hover:bg-surface-raised hover:text-contrast",
            )}
          >
            <Plus width={14} height={14} />
          </button>
        ) : null}
      </div>
      {adding ? <NewChannelInput onDone={() => setAdding(false)} /> : null}
      {!channels.length && !adding ? (
        <p className="py-1 pl-9.5 text-xs text-muted">
          {t(I18nKey.CHANNELS$NONE)}
        </p>
      ) : null}
      <ul className="flex flex-col gap-0.5" data-testid="sidebar-channels-list">
        {channels.map((channel) => (
          <li
            key={channel.name}
            className="group relative"
            data-testid="sidebar-channel"
          >
            <NavigationLink
              to={channelPath(channel.name)}
              className={cn(
                sidebarNavRowClassName(),
                SIDEBAR_ROW_INTERACTIVE_CLASS.idle,
                "pr-2.5",
              )}
            >
              <span className={SIDEBAR_ICON_SLOT_CLASS}>
                <Hash width={16} height={16} aria-hidden />
              </span>
              <span className="min-w-0 flex-1 truncate">{channel.name}</span>
              {channel.artifact_count ? (
                <span className="shrink-0 text-xs text-muted group-hover:invisible">
                  {channel.artifact_count}
                </span>
              ) : null}
            </NavigationLink>
            {canWrite ? (
              <button
                type="button"
                data-testid="sidebar-channel-delete"
                aria-label={t(I18nKey.CHANNELS$DELETE, { name: channel.name })}
                title={t(I18nKey.CHANNELS$DELETE, { name: channel.name })}
                onClick={() => setDeleting(channel.name)}
                className={cn(
                  "absolute right-1.5 top-1/2 -translate-y-1/2 rounded p-1 text-muted hover:text-foreground",
                  hoverRevealActionClassName(deleting === channel.name),
                )}
              >
                <Trash2 width={14} height={14} aria-hidden />
              </button>
            ) : null}
          </li>
        ))}
      </ul>
      {deleting ? (
        <ConfirmationModal
          text={t(I18nKey.CHANNELS$DELETE_CONFIRM, { name: deleting })}
          confirmText={t(I18nKey.BUTTON$DELETE)}
          isConfirming={remove.isPending}
          onCancel={() => setDeleting(null)}
          onConfirm={() => remove.mutate(deleting)}
        />
      ) : null}
    </section>
  );
}

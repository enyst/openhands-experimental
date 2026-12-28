import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ArrowUpCircle } from "lucide-react";
import { getLockedCloudHost } from "#/api/agent-server-config";
import { exactRevision } from "#/api/agent-canvas-updates";
import { CANVAS_REVISION } from "#/api/canvas-revision";
import { useCanvasRevision } from "#/hooks/query/use-source-revisions";
import { I18nKey } from "#/i18n/declaration";
import { AgentCanvasVersionModal } from "./agent-canvas-version-modal";

export function AgentCanvasUpdateCard({
  hideWhenUpToDate = false,
}: {
  hideWhenUpToDate?: boolean;
}) {
  const { t } = useTranslation("openhands");
  const [open, setOpen] = useState(false);
  const locked = getLockedCloudHost() !== null;
  const canvas = useCanvasRevision(!locked);
  if (locked) return null;
  const { data } = canvas;
  const newer = data?.status === "newer";
  const running = exactRevision(CANVAS_REVISION);
  const featured = newer ? data.main : data?.running;
  const show = !hideWhenUpToDate || newer;
  return (
    <>
      {show && (
        <section data-testid="agent-canvas-update-card">
          <button
            type="button"
            aria-haspopup="dialog"
            data-testid={
              hideWhenUpToDate
                ? "agent-canvas-version-tile"
                : "agent-canvas-update-toggle"
            }
            onClick={() => setOpen(true)}
            className="flex w-full min-w-0 flex-col gap-1 rounded-md border border-border bg-base-secondary px-3 py-2 text-left text-xs text-muted hover:bg-surface-raised"
          >
            <span className="flex w-full items-center gap-2">
              <span className="flex-1 truncate text-sm font-semibold text-contrast">
                {t(I18nKey.SETTINGS$APP_UPDATE_CARD_TITLE)}
              </span>
              {newer && (
                <ArrowUpCircle
                  aria-hidden
                  className="size-4 shrink-0 text-info dark:text-canvas-update"
                />
              )}
            </span>
            <span>
              {t(I18nKey.COMMON$RUNNING)}{" "}
              <code>
                {running?.slice(0, 10) ??
                  t(I18nKey.SETTINGS$RUNNING_VERSIONS_NOT_REPORTED)}
              </code>
            </span>
            {newer && (
              <span
                data-testid="agent-canvas-update-badge"
                className="text-info dark:text-canvas-update"
              >
                {t(I18nKey.SETTINGS$SOURCE_AVAILABLE)}{" "}
                <code>{featured?.sha.slice(0, 10)}</code>
              </span>
            )}
            {data?.status === "current" && (
              <span
                data-testid="agent-canvas-update-badge"
                className="text-success"
              >
                {t(I18nKey.SETTINGS$APP_UPDATE_BADGE_UP_TO_DATE)}
              </span>
            )}
            {featured?.title && (
              <span
                className="line-clamp-2 w-full break-words text-contrast"
                title={featured.title}
              >
                {featured.title}
              </span>
            )}
          </button>
        </section>
      )}
      {open && (
        <AgentCanvasVersionModal
          canvas={canvas}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}

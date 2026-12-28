import { useTranslation } from "react-i18next";
import {
  CANVAS_REPO,
  SERVER_REPO,
  type Repository,
  type Revision,
  type RevisionCheck,
} from "#/api/agent-canvas-updates";
import { BrandButton } from "#/components/features/settings/brand-button";
import { BaseModalTitle } from "#/components/shared/modals/confirmation-modals/base-modal";
import { ModalBackdrop } from "#/components/shared/modals/modal-backdrop";
import {
  MODAL_MAX_WIDTH_VIEWPORT,
  ModalBody,
} from "#/components/shared/modals/modal-body";
import { ModalCloseButton } from "#/components/shared/modals/modal-close-button";
import {
  type useCanvasRevision,
  useServerRevision,
} from "#/hooks/query/use-source-revisions";
import { I18nKey } from "#/i18n/declaration";
import { cn } from "#/utils/utils";
import defaults from "../../../../config/defaults.json";

const MAIN_BRANCH = "main";

function Commit({
  repo,
  label,
  revision,
}: {
  repo: Repository;
  label: string;
  revision?: Revision;
}) {
  const { t } = useTranslation("openhands");
  return (
    <div className="text-sm">
      <span className="text-muted">{label} </span>
      {revision ? (
        <a
          className="font-mono underline"
          href={`https://github.com/enyst/${repo}/commit/${revision.sha}`}
          rel="noreferrer"
          target="_blank"
          title={revision.sha}
        >
          {revision.sha.slice(0, 10)}
        </a>
      ) : (
        t(I18nKey.SETTINGS$RUNNING_VERSIONS_NOT_REPORTED)
      )}
      {revision?.title && <p className="break-words">{revision.title}</p>}
    </div>
  );
}

function Source({
  repo,
  check,
  checking,
}: {
  repo: Repository;
  check?: RevisionCheck;
  checking: boolean;
}) {
  const { t } = useTranslation("openhands");
  const server = repo === SERVER_REPO;
  const pin = defaults.agentServerSource.ref;
  return (
    <section className="flex w-full min-w-0 flex-col gap-2 border-t border-border pt-3">
      <h3 className="font-semibold">{repo}</h3>
      <Commit
        repo={repo}
        label={t(I18nKey.COMMON$RUNNING)}
        revision={check?.running}
      />
      {server && (
        <Commit
          repo={repo}
          label={t(I18nKey.SETTINGS$SOURCE_PIN)}
          revision={{ sha: pin }}
        />
      )}
      {check?.main && check.status !== "current" && (
        <Commit
          repo={repo}
          label={
            !server && check.status === "newer"
              ? t(I18nKey.SETTINGS$SOURCE_AVAILABLE)
              : MAIN_BRANCH
          }
          revision={check.main}
        />
      )}
      <p className="text-xs text-muted" aria-live="polite">
        {checking && t(I18nKey.SETTINGS$APP_UPDATE_CHECKING)}
        {!checking && check?.status === "current" && (
          <>
            {MAIN_BRANCH} · {t(I18nKey.SETTINGS$APP_UPDATE_BADGE_UP_TO_DATE)}
          </>
        )}
        {!checking &&
          server &&
          check?.status === "newer" &&
          t(I18nKey.SETTINGS$SOURCE_SERVER_NEWER)}
        {!checking &&
          (!check || check.status === "unknown") &&
          t(I18nKey.SETTINGS$VERSION_CHECK_UNAVAILABLE)}
      </p>
    </section>
  );
}

export function AgentCanvasVersionModal({
  canvas,
  onClose,
}: {
  canvas: ReturnType<typeof useCanvasRevision>;
  onClose: () => void;
}) {
  const { t } = useTranslation("openhands");
  const server = useServerRevision();
  const title = t(I18nKey.SETTINGS$APP_UPDATE_CARD_TITLE);
  return (
    <ModalBackdrop onClose={onClose} aria-label={title}>
      <ModalBody
        width="md"
        className={cn(
          "relative dialog-content-height items-start overflow-auto border border-border",
          MODAL_MAX_WIDTH_VIEWPORT,
        )}
        testID="agent-canvas-update-modal"
      >
        <ModalCloseButton
          onClose={onClose}
          testId="close-agent-canvas-update-modal"
        />
        <div className="pr-10">
          <BaseModalTitle title={title} />
        </div>
        <div
          data-testid="agent-canvas-update-status"
          className="flex w-full min-w-0 flex-col gap-4"
        >
          <Source
            repo={CANVAS_REPO}
            check={canvas.data}
            checking={canvas.isFetching}
          />
          <Source
            repo={SERVER_REPO}
            check={server.isEnabled ? server.data : undefined}
            checking={server.isFetching}
          />
        </div>
        <BrandButton
          testId="agent-canvas-update-check-button"
          type="button"
          variant="secondary"
          className="w-full"
          isDisabled={canvas.isFetching || server.isFetching}
          onClick={() => {
            void canvas.refetch();
            if (server.isEnabled) void server.refetch();
          }}
        >
          {t(I18nKey.SETTINGS$APP_UPDATE_CHECK_BUTTON)}
        </BrandButton>
      </ModalBody>
    </ModalBackdrop>
  );
}

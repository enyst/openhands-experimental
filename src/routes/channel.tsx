import { useParams } from "react-router";
import { useTranslation } from "react-i18next";
import { Hash } from "lucide-react";
import { HttpError } from "@openhands/typescript-client";
import { I18nKey } from "#/i18n/declaration";
import { NavigationLink } from "#/components/shared/navigation-link";
import { ProjectsOffNotice } from "#/components/features/projects/projects-off-notice";
import { useAuthorName } from "#/components/features/documents/document-threads";
import { useChannelArtifacts } from "#/hooks/query/use-documents";
import { useProjectsEnabled } from "#/hooks/query/use-projects";
import { projectFilePath, projectPath } from "#/utils/project-paths";
import { formatTimeDelta } from "#/utils/format-time-delta";
import { asideFreeMainScrollClassName } from "#/utils/settings-like-page-layout-classes";

/**
 * /channels/:channelName: the files filed in a channel, from every project,
 * newest first. A file opens on its own page, with its comments.
 */
export default function ChannelPage() {
  const { t } = useTranslation("openhands");
  const { channelName } = useParams();
  const enabled = useProjectsEnabled();
  const authorName = useAuthorName();
  const { data, error } = useChannelArtifacts(channelName);

  let body: React.ReactNode;
  if (!enabled) {
    body = <ProjectsOffNotice />;
  } else if (error instanceof HttpError && error.status === 404) {
    body = (
      <p className="text-sm text-muted">
        {t(I18nKey.CHANNELS$NOT_FOUND, { name: channelName })}
      </p>
    );
  } else if (error) {
    body = (
      <p role="alert" className="text-sm text-danger">
        {t(I18nKey.CHANNELS$LOAD_FAILED)}
      </p>
    );
  } else if (!data) {
    body = <p className="text-sm text-muted">{t(I18nKey.PROJECTS$LOADING)}</p>;
  } else if (!data.artifacts.length) {
    body = <p className="text-sm text-muted">{t(I18nKey.CHANNELS$EMPTY)}</p>;
  } else {
    body = (
      <ul
        data-testid="channel-files"
        className="flex flex-col divide-y divide-border rounded-lg border border-control"
      >
        {data.artifacts.map((artifact) => (
          <li
            key={`${artifact.project_id}/${artifact.name}`}
            data-testid="channel-file"
            className="flex flex-col gap-0.5 px-3 py-2"
          >
            <NavigationLink
              to={projectFilePath(artifact.project_id, artifact.name)}
              className="w-fit text-sm font-medium text-foreground hover:underline"
            >
              {artifact.name}
            </NavigationLink>
            <span className="flex flex-wrap gap-x-3 text-xs text-muted">
              <NavigationLink
                to={projectPath(artifact.project_id)}
                className="hover:text-foreground"
              >
                {artifact.project_name}
              </NavigationLink>
              <span>
                {t(I18nKey.DOCUMENTS$SAVED_BY, {
                  name: authorName(artifact.by, artifact.by_name),
                })}
              </span>
              <span>{formatTimeDelta(artifact.updated_at)}</span>
            </span>
          </li>
        ))}
      </ul>
    );
  }

  return (
    <div data-testid="channel-page" className="flex h-full">
      <main className={asideFreeMainScrollClassName}>
        <div className="mx-auto flex w-full min-w-0 max-w-260 flex-col gap-6">
          <h1
            data-testid="channel-name"
            className="flex items-center gap-1.5 text-xl font-medium leading-6 text-foreground"
          >
            <Hash width={18} height={18} aria-hidden />
            {data?.channel ?? channelName}
          </h1>
          {body}
        </div>
      </main>
    </div>
  );
}

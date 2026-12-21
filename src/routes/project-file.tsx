import React from "react";
import { useParams } from "react-router";
import { useTranslation } from "react-i18next";
import { useMutation } from "@tanstack/react-query";
import { ArrowLeft, Download } from "lucide-react";
import { HttpError } from "@openhands/typescript-client";
import { I18nKey } from "#/i18n/declaration";
import { NavigationLink } from "#/components/shared/navigation-link";
import { ProjectsOffNotice } from "#/components/features/projects/projects-off-notice";
import { ProjectFilePreview } from "#/components/features/projects/project-files";
import {
  MarkdownDocument,
  type DocumentSelection,
} from "#/components/features/documents/markdown-document";
import {
  DocumentThreads,
  useAuthorName,
} from "#/components/features/documents/document-threads";
import { ArtifactChannelSelect } from "#/components/features/documents/artifact-channel-select";
import DocumentsService from "#/api/projects-service/documents-service.api";
import { isArchivedProject } from "#/api/projects-service/projects-service.api";
import { useIsReadMember } from "#/hooks/query/use-member-sign-in";
import { useProject, useProjectsEnabled } from "#/hooks/query/use-projects";
import {
  useArtifactComments,
  useArtifactVersions,
  useArtifactVersionText,
} from "#/hooks/query/use-documents";
import { projectPath } from "#/utils/project-paths";
import { projectArtifactKind } from "#/utils/project-artifact-kind";
import { downloadBlob, cn } from "#/utils/utils";
import { displayApiErrorToast } from "#/utils/custom-toast-handlers";
import { formatTimeDelta } from "#/utils/format-time-delta";
import { asideFreeMainScrollClassName } from "#/utils/settings-like-page-layout-classes";

const isMarkdown = (name: string) => /\.(md|markdown)$/i.test(name);

/**
 * /projects/:projectId/files/:name: one project file with its versions and
 * channel. A Markdown file renders as a document with its comment threads,
 * refreshed while it is open so an agent's new version and replies appear
 * without a reload.
 */
export default function ProjectFilePage() {
  const { t } = useTranslation("openhands");
  const { projectId, name } = useParams();
  const enabled = useProjectsEnabled();
  const isReadMember = useIsReadMember();
  const authorName = useAuthorName();
  const { data: project } = useProject(projectId);
  const comments = useArtifactComments(projectId, name);
  const current = comments.data?.artifact;
  const currentVersion = current?.version ?? 1;
  const [pickedVersion, setPickedVersion] = React.useState<number | null>(null);
  const version = pickedVersion ?? currentVersion;
  const isCurrent = version === currentVersion;
  const versions = useArtifactVersions(projectId, name, currentVersion);
  const shown =
    versions.data?.find((v) => v.version === version) ?? current ?? null;
  const markdown = !!name && isMarkdown(name);
  const text = useArtifactVersionText(
    projectId,
    markdown ? name : undefined,
    version,
  );
  const [selection, setSelection] = React.useState<DocumentSelection | null>(
    null,
  );
  const [activeThreadId, setActiveThreadId] = React.useState<string | null>(
    null,
  );
  const [located, setLocated] = React.useState<Set<string> | null>(null);
  const readOnly = isReadMember || (!!project && isArchivedProject(project));

  const download = useMutation({
    mutationFn: async () => {
      downloadBlob(
        await DocumentsService.readVersionBlob(projectId!, name!, version),
        name!,
      );
    },
    meta: { disableToast: true },
    onError: (error) =>
      displayApiErrorToast(error, t(I18nKey.PROJECTS$FILE_DOWNLOAD_FAILED)),
  });

  let body: React.ReactNode;
  if (!enabled) {
    body = <ProjectsOffNotice />;
  } else if (
    comments.error instanceof HttpError &&
    comments.error.status === 404
  ) {
    body = (
      <p className="text-sm text-muted">{t(I18nKey.DOCUMENTS$NOT_FOUND)}</p>
    );
  } else if (comments.error) {
    body = (
      <p role="alert" className="text-sm text-danger">
        {t(I18nKey.DOCUMENTS$LOAD_FAILED)}
      </p>
    );
  } else if (!current || !projectId || !name) {
    body = <p className="text-sm text-muted">{t(I18nKey.PROJECTS$LOADING)}</p>;
  } else {
    let document: React.ReactNode;
    if (markdown) {
      document =
        text.data !== undefined ? (
          <MarkdownDocument
            markdown={text.data}
            threads={comments.data?.threads ?? []}
            activeThreadId={activeThreadId}
            onSelectThread={setActiveThreadId}
            onSelect={readOnly || !isCurrent ? undefined : setSelection}
            onLocated={setLocated}
          />
        ) : (
          <p className="text-sm text-muted">
            {text.isError
              ? t(I18nKey.PROJECTS$FILE_PREVIEW_FAILED)
              : t(I18nKey.PROJECTS$LOADING)}
          </p>
        );
    } else if (isCurrent && projectArtifactKind(name) !== "other") {
      document = (
        <ProjectFilePreview projectId={projectId} artifact={current} />
      );
    } else {
      document = (
        <p className="text-sm text-muted">
          {t(I18nKey.PROJECTS$FILE_NO_PREVIEW)}
        </p>
      );
    }
    body = (
      <>
        <header className="flex flex-col gap-2">
          <h1
            data-testid="project-file-name"
            className="break-all text-xl font-medium leading-6 text-foreground"
          >
            {name}
          </h1>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-muted">
            <label className="flex items-center gap-1.5">
              <span className="sr-only">{t(I18nKey.DOCUMENTS$VERSIONS)}</span>
              <select
                data-testid="project-file-version"
                className="rounded-md border border-control bg-canvas-base px-1.5 py-0.5 text-xs text-foreground"
                value={version}
                onChange={(event) => {
                  const value = Number(event.target.value);
                  setPickedVersion(value === currentVersion ? null : value);
                  setSelection(null);
                }}
              >
                {(versions.data ?? [current]).map((v) => (
                  <option key={v.version ?? 1} value={v.version ?? 1}>
                    {v.version === currentVersion
                      ? t(I18nKey.DOCUMENTS$VERSION_CURRENT, {
                          version: v.version ?? 1,
                        })
                      : t(I18nKey.DOCUMENTS$VERSION, { version: v.version })}
                  </option>
                ))}
              </select>
            </label>
            {shown ? (
              <span data-testid="project-file-saved-by">
                {t(I18nKey.DOCUMENTS$SAVED_BY, {
                  name: authorName(shown.by, shown.by_name),
                })}{" "}
                · {formatTimeDelta(shown.updated_at)}
              </span>
            ) : null}
            <ArtifactChannelSelect
              projectId={projectId}
              name={name}
              channel={current.channel}
              canWrite={!readOnly}
            />
            <button
              type="button"
              data-testid="project-file-download-version"
              className="inline-flex items-center gap-1 hover:text-foreground"
              disabled={download.isPending}
              onClick={() => download.mutate()}
            >
              <Download width={12} height={12} aria-hidden />
              {t(I18nKey.DOCUMENTS$DOWNLOAD_VERSION, { version })}
            </button>
          </div>
        </header>
        <div className="grid gap-6 lg:grid-cols-3">
          <div
            className={cn(
              "min-w-0 rounded-lg border border-control bg-surface px-6 py-4",
              markdown ? "lg:col-span-2" : "lg:col-span-3",
            )}
          >
            {document}
          </div>
          {markdown ? (
            <DocumentThreads
              projectId={projectId}
              name={name}
              version={version}
              threads={comments.data?.threads ?? []}
              located={text.data !== undefined ? located : null}
              activeThreadId={activeThreadId}
              onActivate={setActiveThreadId}
              selection={selection}
              onCommented={() => {
                setSelection(null);
                window.getSelection()?.removeAllRanges();
              }}
              canWrite={!readOnly}
              canComment={isCurrent}
            />
          ) : null}
        </div>
      </>
    );
  }

  return (
    <div data-testid="project-file-page" className="flex h-full">
      <main className={asideFreeMainScrollClassName}>
        <div className="mx-auto flex w-full min-w-0 max-w-300 flex-col gap-6">
          {projectId ? (
            <NavigationLink
              to={projectPath(projectId)}
              className="flex w-fit items-center gap-1 text-sm text-muted hover:text-foreground"
            >
              <ArrowLeft width={14} height={14} aria-hidden />
              {project?.name ?? t(I18nKey.PROJECTS$TITLE)}
            </NavigationLink>
          ) : null}
          {body}
        </div>
      </main>
    </div>
  );
}

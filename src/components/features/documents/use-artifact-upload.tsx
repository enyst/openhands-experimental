import React from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { HttpError } from "@openhands/typescript-client";
import { I18nKey } from "#/i18n/declaration";
import { ConfirmationModal } from "#/components/shared/modals/confirmation-modal";
import DocumentsService, {
  type DocumentArtifact,
} from "#/api/projects-service/documents-service.api";
import type { ProjectArtifact } from "#/api/projects-service/projects-service.api";
import { useActiveBackend } from "#/contexts/active-backend-context";
import { projectsQueryRoot } from "#/hooks/query/use-projects";
import {
  displayApiErrorToast,
  displayErrorToast,
} from "#/utils/custom-toast-handlers";

/** The version a refused save names as current, when the server sent one. */
function currentVersionOf(error: HttpError): number | undefined {
  const body = error.response as
    { detail?: { current?: { version?: unknown } | null } } | undefined;
  const version = body?.detail?.current?.version;
  return typeof version === "number" ? version : undefined;
}

/**
 * Uploading a file into a project. A new name is saved at once. A file over
 * an existing one asks first, naming the version it replaces: a file picked
 * from disk does not say which version it was edited from, so the writer
 * confirms it is the current one, and that version is sent as the base. A
 * save by someone else in the meantime is then refused instead of lost.
 */
export function useArtifactUpload(
  projectId: string,
  artifacts: ProjectArtifact[] | undefined,
  onUploaded: (artifact: DocumentArtifact) => void,
) {
  const { t } = useTranslation("openhands");
  const queryClient = useQueryClient();
  const { backend } = useActiveBackend();
  const [replacing, setReplacing] = React.useState<{
    file: File;
    version: number;
  } | null>(null);

  const upload = useMutation({
    mutationFn: ({ file, base }: { file: File; base?: number }) =>
      DocumentsService.uploadArtifact(projectId, file, base),
    meta: { disableToast: true },
    onSuccess: (artifact) => {
      setReplacing(null);
      onUploaded(artifact);
    },
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: projectsQueryRoot(backend) }),
    onError: (error, { file, base }) => {
      setReplacing(null);
      // Someone saved while the writer was deciding on a replace: say so in
      // words, not with the server's message, which is written for agents.
      // Other conflicts (such as a name differing only in case) keep the
      // server's message.
      const current =
        error instanceof HttpError && error.status === 409
          ? currentVersionOf(error)
          : undefined;
      if (base !== undefined && current !== undefined) {
        displayErrorToast(
          t(I18nKey.DOCUMENTS$REPLACE_STALE, {
            name: file.name,
            version: current,
          }),
        );
        return;
      }
      displayApiErrorToast(error, t(I18nKey.PROJECTS$UPLOAD_FAILED));
    },
  });

  const start = (file: File) => {
    const existing = artifacts?.find((a) => a.name === file.name);
    if (existing) {
      setReplacing({ file, version: existing.version ?? 1 });
    } else {
      upload.mutate({ file });
    }
  };

  const confirmation = replacing ? (
    <ConfirmationModal
      text={t(I18nKey.DOCUMENTS$REPLACE_CONFIRM, {
        name: replacing.file.name,
        version: replacing.version,
        next: replacing.version + 1,
      })}
      confirmText={t(I18nKey.DOCUMENTS$REPLACE)}
      isConfirming={upload.isPending}
      onCancel={() => setReplacing(null)}
      onConfirm={() =>
        upload.mutate({ file: replacing.file, base: replacing.version })
      }
    />
  ) : null;

  return { start, isPending: upload.isPending, confirmation };
}

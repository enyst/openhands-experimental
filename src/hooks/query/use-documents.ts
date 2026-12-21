import { useQuery } from "@tanstack/react-query";
import DocumentsService from "#/api/projects-service/documents-service.api";
import { useActiveBackend } from "#/contexts/active-backend-context";
import { projectsQueryRoot, useProjectsEnabled } from "./use-projects";

/**
 * How often an open document, its threads and a channel page are refetched,
 * so an agent's new version and replies appear without a reload. They are
 * refetched on window focus too.
 */
export const DOCUMENT_REFRESH_MS = 15_000;

/** The current version's record and every comment thread on it. */
export function useArtifactComments(
  projectId: string | undefined,
  name: string | undefined,
) {
  const { backend } = useActiveBackend();
  const enabled = useProjectsEnabled();
  return useQuery({
    queryKey: [...projectsQueryRoot(backend), "comments", projectId, name],
    queryFn: () => DocumentsService.listComments(projectId!, name!),
    enabled: enabled && !!projectId && !!name,
    refetchInterval: DOCUMENT_REFRESH_MS,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: true,
    meta: { disableToast: true },
  });
}

export function useArtifactVersions(
  projectId: string | undefined,
  name: string | undefined,
  currentVersion: number | undefined,
) {
  const { backend } = useActiveBackend();
  const enabled = useProjectsEnabled();
  return useQuery({
    queryKey: [
      ...projectsQueryRoot(backend),
      "versions",
      projectId,
      name,
      currentVersion,
    ],
    queryFn: () => DocumentsService.listVersions(projectId!, name!),
    enabled: enabled && !!projectId && !!name && !!currentVersion,
    meta: { disableToast: true },
  });
}

/** One version's text. A version never changes, so it is fetched once. */
export function useArtifactVersionText(
  projectId: string | undefined,
  name: string | undefined,
  version: number | undefined,
) {
  const { backend } = useActiveBackend();
  return useQuery({
    queryKey: [
      ...projectsQueryRoot(backend),
      "version-text",
      projectId,
      name,
      version,
    ],
    queryFn: () =>
      DocumentsService.readVersionText(projectId!, name!, version!),
    enabled: !!projectId && !!name && !!version,
    staleTime: Infinity,
    meta: { disableToast: true },
  });
}

export function useChannels() {
  const { backend } = useActiveBackend();
  const enabled = useProjectsEnabled();
  return useQuery({
    queryKey: [...projectsQueryRoot(backend), "channels"],
    queryFn: () => DocumentsService.listChannels(),
    enabled,
    staleTime: 10_000,
    refetchInterval: 30_000,
    refetchIntervalInBackground: false,
    meta: { disableToast: true },
  });
}

export function useChannelArtifacts(name: string | undefined) {
  const { backend } = useActiveBackend();
  const enabled = useProjectsEnabled();
  return useQuery({
    queryKey: [...projectsQueryRoot(backend), "channel", name],
    queryFn: () => DocumentsService.listChannelArtifacts(name!),
    enabled: enabled && !!name,
    refetchInterval: DOCUMENT_REFRESH_MS,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: true,
    meta: { disableToast: true },
  });
}

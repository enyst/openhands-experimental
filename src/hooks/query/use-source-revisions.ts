import { useQuery } from "@tanstack/react-query";
import {
  CANVAS_REPO,
  SERVER_REPO,
  checkRevision,
  type RevisionCheck,
} from "#/api/agent-canvas-updates";
import { CANVAS_REVISION } from "#/api/canvas-revision";
import RunningVersionsService from "#/api/running-versions-service";
import { useActiveBackend } from "#/contexts/active-backend-context";
import { APP_UPDATE_QUERY_KEYS } from "./query-keys";

const options = {
  retry: false,
  staleTime: 15 * 60_000,
  gcTime: 15 * 60_000,
  refetchOnWindowFocus: false,
  networkMode: "always",
  meta: { disableToast: true },
} as const;

export function useCanvasRevision(enabled: boolean) {
  return useQuery({
    ...options,
    enabled,
    queryKey: APP_UPDATE_QUERY_KEYS.revision(CANVAS_REPO, CANVAS_REVISION),
    queryFn: () => checkRevision(CANVAS_REPO, CANVAS_REVISION),
  });
}

export function useServerRevision() {
  const active = useActiveBackend();
  const { backend } = active;
  // A seeded backend can be edited. Check its actual target, including path,
  // before passing a server-reported revision to the public repository.
  const hosted =
    backend.kind === "local" &&
    !backend.marsSessionId &&
    typeof window !== "undefined" &&
    backend.host === window.location.origin;
  // Keep credentials out of the key; connectionRevision tracks edits.
  // eslint-disable-next-line @tanstack/query/exhaustive-deps
  return useQuery<RevisionCheck>({
    ...options,
    enabled: hosted,
    queryKey: APP_UPDATE_QUERY_KEYS.server(
      backend.id,
      hosted ? backend.host : "",
      backend.connectionRevision,
    ),
    queryFn: async () => {
      if (!hosted) return { status: "unknown" };
      const versions = await RunningVersionsService.getBackendVersions(active);
      return checkRevision(SERVER_REPO, versions?.buildRevision);
    },
  });
}

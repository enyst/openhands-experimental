import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import ProjectsService, {
  isArchivedProject,
  projectIdKey,
} from "#/api/projects-service/projects-service.api";
import type { AppConversation } from "#/api/conversation-service/agent-server-conversation-service.types";
import { useActiveBackend } from "#/contexts/active-backend-context";
import {
  projectsQueryRoot,
  useProject,
  useProjectsEnabled,
} from "#/hooks/query/use-projects";
import { useIsReadMember } from "#/hooks/query/use-member-sign-in";
import { I18nKey } from "#/i18n/declaration";
import { getConversationResolution } from "#/utils/conversation-tag-flags";
import { displayApiErrorToast } from "#/utils/custom-toast-handlers";

/**
 * Matches this conversation's cached detail whichever id form keyed it: the
 * route uses the plain hex id, the server's `id` has dashes.
 */
export const conversationDetailFilter = (id: string) => {
  const key = projectIdKey(id).toLowerCase();
  return {
    queryKey: ["user", "conversation"],
    predicate: (query: { queryKey: readonly unknown[] }) =>
      projectIdKey(String(query.queryKey[2] ?? "")).toLowerCase() === key,
  };
};

export interface ResolveConversationCommand {
  /** Whether the conversation is resolved now, so the command reopens it. */
  resolved: boolean;
  isPending: boolean;
  run: () => void;
}

/**
 * Resolve or Reopen for a project worker, from the conversation itself. The
 * project's routes do the work; the server owns the tags. Undefined when the
 * conversation is in no project, is the project's coordinator (which never
 * resolves), its project is archived, or the user is a read member (Guest
 * included), who cannot change it.
 */
export function useResolveProjectConversation(
  conversation: Pick<AppConversation, "id" | "tags"> | null | undefined,
): ResolveConversationCommand | undefined {
  const { t } = useTranslation("openhands");
  const queryClient = useQueryClient();
  const { backend } = useActiveBackend();
  const projectsEnabled = useProjectsEnabled();
  const isReadMember = useIsReadMember();
  const projectId = conversation?.tags?.project;
  const { data: project } = useProject(projectId);
  const resolved = getConversationResolution(conversation?.tags) !== null;

  const mutation = useMutation({
    mutationFn: ({ id, pid }: { id: string; pid: string }) =>
      ProjectsService.setConversationResolved(pid, id, !resolved),
    meta: { disableToast: true },
    onSettled: (_data, _error, { id }) =>
      Promise.all([
        queryClient.invalidateQueries(conversationDetailFilter(id)),
        queryClient.invalidateQueries({ queryKey: ["user", "conversations"] }),
        queryClient.invalidateQueries({ queryKey: projectsQueryRoot(backend) }),
      ]),
    onError: (error) =>
      displayApiErrorToast(error, t(I18nKey.PROJECTS$UPDATE_FAILED)),
  });

  // Turning Projects off disables the query but keeps its cached project.
  if (
    !projectsEnabled ||
    isReadMember ||
    !conversation ||
    !projectId ||
    !project
  ) {
    return undefined;
  }
  if (isArchivedProject(project)) return undefined;
  const coordinatorId = project.coordinator_conversation_id;
  if (
    coordinatorId &&
    projectIdKey(coordinatorId) === projectIdKey(conversation.id)
  ) {
    return undefined;
  }
  return {
    resolved,
    isPending: mutation.isPending,
    run: () => mutation.mutate({ id: conversation.id, pid: projectId }),
  };
}

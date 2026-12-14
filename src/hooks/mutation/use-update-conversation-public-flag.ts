import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import AgentServerConversationService from "#/api/conversation-service/agent-server-conversation-service.api";
import { I18nKey } from "#/i18n/declaration";
import { displayApiErrorToast } from "#/utils/custom-toast-handlers";

export const useUpdateConversationPublicFlag = () => {
  const queryClient = useQueryClient();
  const { t } = useTranslation();

  return useMutation({
    // This hook toasts the server's reason itself; skip the global toast.
    meta: { disableToast: true },
    mutationFn: (variables: { conversationId: string; isPublic: boolean }) =>
      AgentServerConversationService.updateConversationPublicFlag(
        variables.conversationId,
        variables.isPublic,
      ),
    onMutate: async (variables) => {
      const conversationQueryKey = [
        "user",
        "conversation",
        variables.conversationId,
      ] as const;

      await queryClient.cancelQueries({ queryKey: conversationQueryKey });

      const previousEntries = queryClient.getQueriesData({
        queryKey: conversationQueryKey,
      });

      queryClient.setQueriesData(
        { queryKey: conversationQueryKey },
        (old: unknown) =>
          old && typeof old === "object"
            ? { ...old, public: variables.isPublic }
            : old,
      );

      return { previousEntries };
    },
    onError: (err, variables, context) => {
      context?.previousEntries?.forEach(([queryKey, data]) => {
        queryClient.setQueryData(queryKey, data);
      });
      displayApiErrorToast(
        err,
        t(I18nKey.CONVERSATION$FAILED_TO_UPDATE_PUBLIC_SHARING),
      );
    },
    onSettled: (_data, _error, variables) => {
      queryClient.invalidateQueries({
        queryKey: ["user", "conversation", variables.conversationId],
      });
      queryClient.invalidateQueries({
        queryKey: ["user", "conversations"],
      });
    },
  });
};

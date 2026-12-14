import { Navigate, redirect } from "react-router";
import { readPinnedHomeRoute } from "#/hooks/use-pinned-home-route";
import { useIsReadMember } from "#/hooks/query/use-member-sign-in";
import { usePaginatedConversations } from "#/hooks/query/use-paginated-conversations";
import {
  ARCHIVED_CONVERSATION_TAG_KEY,
  hasConversationTagFlag,
} from "#/utils/conversation-tag-flags";
import { isEffectivelyArchivedConversation } from "#/utils/conversation-archive-status";
import HomeScreen from "./home";

/**
 * With a home pin set for the active backend + org, `/` redirects to the
 * pinned page. `readPinnedHomeRoute` only returns routes that currently
 * resolve (never `/` itself), so a stale pin falls back to the default
 * home with no error and no redirect loop; the built-in home stays
 * reachable unmodified at /conversations.
 */
export const clientLoader = () => {
  const pinnedRoute = readPinnedHomeRoute();
  if (pinnedRoute) return redirect(pinnedRoute);
  return null;
};

/**
 * A read member cannot start a conversation, so `/` opens the most recent
 * one (the sidebar's first visible row) instead of the greyed-out launcher.
 * With none (or only archived ones loaded), and for writers, it is Home.
 */
export default function IndexHome() {
  const isReadMember = useIsReadMember();
  const { data } = usePaginatedConversations();
  // The sidebar's rule: archived rows and rows whose runtime is gone for
  // good are hidden, so skip them here too.
  const latestId = data?.pages
    .flatMap((page) => page.items)
    .find(
      (conversation) =>
        !isEffectivelyArchivedConversation(
          conversation.sandbox_status,
          hasConversationTagFlag(
            conversation.tags,
            ARCHIVED_CONVERSATION_TAG_KEY,
          ),
        ),
    )?.id;
  if (isReadMember && latestId)
    return <Navigate to={`/conversations/${latestId}`} replace />;
  return <HomeScreen />;
}

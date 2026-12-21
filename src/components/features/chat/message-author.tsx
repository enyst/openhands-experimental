import { useCurrentMember } from "#/hooks/query/use-members";
import type { MessageAuthor } from "#/types/agent-server/core";

/**
 * The tiny name at the top of a prompt's bubble: the member or agent who sent
 * it, as the Agent Server recorded them. The viewer's own prompts carry none,
 * so a prompt without a name is yours (or older than the recorded authors).
 * Each prompt decides for itself: the page holds only the latest events, so
 * who else wrote in the conversation is not known here.
 */
export function MessageAuthorName({ author }: { author: MessageAuthor }) {
  const { data: me, isPending } = useCurrentMember();
  if (isPending || !author.name || author.id === `member:${me?.id}`) {
    return null;
  }
  return (
    <span
      data-testid="message-author"
      className="-mb-1.5 max-w-48 truncate text-2xs text-muted"
    >
      {author.name}
    </span>
  );
}

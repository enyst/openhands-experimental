import { useCurrentMember } from "#/hooks/query/use-members";
import { useEventStore, type OHEvent } from "#/stores/use-event-store";
import type { MessageAuthor } from "#/types/agent-server/core";
import { isMessageEvent } from "#/types/agent-server/type-guards";

/**
 * The ids of the members who wrote prompts in one events array, indexed once
 * per array like the edits in message-edits.tsx.
 */
const authorIndexes = new WeakMap<object, Set<string>>();

function authorIds(events: readonly OHEvent[]): Set<string> {
  const cached = authorIndexes.get(events);
  if (cached) return cached;
  const ids = new Set<string>();
  for (const event of events) {
    if (isMessageEvent(event) && event.author && !event.sender) {
      ids.add(event.author.id);
    }
  }
  authorIndexes.set(events, ids);
  return ids;
}

/**
 * The tiny name at the top of a prompt's bubble: the member or agent who sent
 * it, as the Agent Server recorded them. Someone alone in their own
 * conversation sees no names; once anyone else has prompted in it, every
 * prompt shows its own.
 */
export function MessageAuthorName({ author }: { author: MessageAuthor }) {
  const { data: me, isPending } = useCurrentMember();
  const othersWrote = useEventStore((state) =>
    [...authorIds(state.events)].some((id) => id !== `member:${me?.id}`),
  );
  if (isPending || !othersWrote || !author.name) return null;
  return (
    <span
      data-testid="message-author"
      className="-mb-1.5 max-w-48 truncate text-2xs text-muted"
    >
      {author.name}
    </span>
  );
}

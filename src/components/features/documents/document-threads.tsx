import React from "react";
import { useTranslation } from "react-i18next";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, RotateCcw } from "lucide-react";
import { I18nKey } from "#/i18n/declaration";
import DocumentsService, {
  type ArtifactComment,
  type ArtifactThread,
} from "#/api/projects-service/documents-service.api";
import { useActiveBackend } from "#/contexts/active-backend-context";
import { projectsQueryRoot } from "#/hooks/query/use-projects";
import { BrandButton } from "#/components/features/settings/brand-button";
import { displayApiErrorToast } from "#/utils/custom-toast-handlers";
import { formatTimeDelta } from "#/utils/format-time-delta";
import { cn } from "#/utils/utils";
import type { DocumentSelection } from "./markdown-document";

/** Who wrote or saved something, for display only. */
export function useAuthorName() {
  const { t } = useTranslation("openhands");
  return (by: string | null | undefined, name: string | null | undefined) => {
    if (name) return name;
    if (by?.startsWith("conversation:")) {
      return t(I18nKey.DOCUMENTS$A_CONVERSATION);
    }
    return t(I18nKey.DOCUMENTS$SOMEONE);
  };
}

const TEXTAREA =
  "w-full resize-y rounded-md border border-control bg-canvas-base px-2 py-1.5 text-sm text-foreground placeholder:text-muted focus:outline-none focus:ring-1 focus:ring-primary";

function Composer({
  testId,
  placeholder,
  submitLabel,
  isPending,
  onSubmit,
  onCancel,
}: {
  testId: string;
  placeholder: string;
  submitLabel: string;
  isPending: boolean;
  onSubmit: (body: string) => Promise<unknown>;
  onCancel?: () => void;
}) {
  const { t } = useTranslation("openhands");
  const [body, setBody] = React.useState("");
  const submit = async () => {
    if (!body.trim()) return;
    try {
      await onSubmit(body.trim());
      setBody("");
    } catch {
      // The mutation shows the error; the text stays to retry.
    }
  };
  return (
    <div className="flex flex-col gap-1.5" data-testid={testId}>
      <textarea
        aria-label={placeholder}
        placeholder={placeholder}
        className={TEXTAREA}
        rows={3}
        value={body}
        onChange={(event) => setBody(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
            event.preventDefault();
            void submit();
          }
        }}
      />
      <div className="flex justify-end gap-2">
        {onCancel ? (
          <BrandButton type="button" variant="secondary" onClick={onCancel}>
            {t(I18nKey.BUTTON$CANCEL)}
          </BrandButton>
        ) : null}
        <BrandButton
          type="button"
          variant="primary"
          testId={`${testId}-submit`}
          isDisabled={!body.trim() || isPending}
          aria-busy={isPending}
          onClick={() => void submit()}
        >
          {submitLabel}
        </BrandButton>
      </div>
    </div>
  );
}

function CommentBody({ comment }: { comment: ArtifactComment }) {
  const authorName = useAuthorName();
  return (
    <div className="flex flex-col gap-0.5">
      <span className="text-xs text-muted">
        <span className="font-medium text-foreground">
          {authorName(comment.by, comment.by_name)}
        </span>{" "}
        · {formatTimeDelta(comment.created_at)}
      </span>
      <p className="whitespace-pre-wrap break-words text-sm text-foreground">
        {comment.body}
      </p>
    </div>
  );
}

function ThreadCard({
  thread,
  outdated,
  active,
  canWrite,
  onActivate,
  onReply,
  onSetResolved,
  isPending,
}: {
  thread: ArtifactThread;
  outdated: boolean;
  active: boolean;
  canWrite: boolean;
  onActivate: () => void;
  onReply: (body: string) => Promise<unknown>;
  onSetResolved: (resolved: boolean) => void;
  isPending: boolean;
}) {
  const { t } = useTranslation("openhands");
  const authorName = useAuthorName();
  const [replying, setReplying] = React.useState(false);
  const resolved = !!thread.resolved_at;
  return (
    <li
      data-testid="document-thread"
      data-thread-id={thread.id}
      data-resolved={resolved}
      data-outdated={outdated}
      className={cn(
        "flex flex-col gap-2 rounded-lg border px-3 py-2",
        active ? "border-primary" : "border-control",
        resolved && "opacity-70",
      )}
    >
      <button
        type="button"
        className="flex flex-col gap-1 text-left"
        onClick={onActivate}
      >
        {thread.anchor ? (
          <span className="line-clamp-2 border-l-2 border-primary/60 pl-2 text-xs italic text-muted">
            {thread.anchor.quote}
          </span>
        ) : null}
        {outdated ? (
          <span
            data-testid="document-thread-outdated"
            title={t(I18nKey.DOCUMENTS$OUTDATED_HINT)}
            className="w-fit rounded bg-contrast/10 px-1.5 text-2xs font-medium uppercase text-muted"
          >
            {t(I18nKey.DOCUMENTS$OUTDATED)}
          </span>
        ) : null}
      </button>
      <CommentBody comment={thread} />
      {thread.replies.length ? (
        <ul className="flex flex-col gap-2 border-l border-control pl-3">
          {thread.replies.map((reply) => (
            <li key={reply.id} data-testid="document-reply">
              <CommentBody comment={reply} />
            </li>
          ))}
        </ul>
      ) : null}
      {resolved ? (
        <span className="text-xs text-muted">
          {t(I18nKey.DOCUMENTS$RESOLVED_BY, {
            name: authorName(thread.resolved_by, thread.resolved_by_name),
          })}
        </span>
      ) : null}
      {canWrite ? (
        <div className="flex flex-col gap-2">
          {replying && !resolved ? (
            <Composer
              testId="document-reply-composer"
              placeholder={t(I18nKey.DOCUMENTS$REPLY_PLACEHOLDER)}
              submitLabel={t(I18nKey.DOCUMENTS$REPLY)}
              isPending={isPending}
              onSubmit={async (body) => {
                await onReply(body);
                setReplying(false);
              }}
              onCancel={() => setReplying(false)}
            />
          ) : null}
          <div className="flex gap-3 text-xs">
            {!resolved && !replying ? (
              <button
                type="button"
                data-testid="document-thread-reply"
                className="text-muted hover:text-foreground"
                onClick={() => setReplying(true)}
              >
                {t(I18nKey.DOCUMENTS$REPLY)}
              </button>
            ) : null}
            <button
              type="button"
              data-testid={
                resolved ? "document-thread-reopen" : "document-thread-resolve"
              }
              disabled={isPending}
              className="inline-flex items-center gap-1 text-muted hover:text-foreground disabled:opacity-50"
              onClick={() => onSetResolved(!resolved)}
            >
              {resolved ? (
                <RotateCcw width={12} height={12} aria-hidden />
              ) : (
                <CheckCircle2 width={12} height={12} aria-hidden />
              )}
              {resolved
                ? t(I18nKey.DOCUMENTS$REOPEN)
                : t(I18nKey.DOCUMENTS$RESOLVE)}
            </button>
          </div>
        </div>
      ) : null}
    </li>
  );
}

/**
 * The comment threads of a Markdown artifact. Write members start a thread
 * on the selected text, reply, resolve and reopen; any write member may act
 * on any thread. Read members see every thread and get no controls.
 */
export function DocumentThreads({
  projectId,
  name,
  version,
  threads,
  located,
  activeThreadId,
  onActivate,
  selection,
  onCommented,
  canWrite,
  canComment,
}: {
  projectId: string;
  name: string;
  /** The version shown; a new thread is made on it. */
  version: number;
  threads: ArtifactThread[];
  /** Threads whose quote the shown version still has. */
  located: Set<string> | null;
  activeThreadId: string | null;
  onActivate: (id: string) => void;
  selection: DocumentSelection | null;
  onCommented: () => void;
  canWrite: boolean;
  /** False while an older version is shown: comments go on the current one. */
  canComment: boolean;
}) {
  const { t } = useTranslation("openhands");
  const queryClient = useQueryClient();
  const { backend } = useActiveBackend();
  const [showResolved, setShowResolved] = React.useState(false);
  const refresh = () =>
    queryClient.invalidateQueries({
      queryKey: [...projectsQueryRoot(backend), "comments", projectId, name],
    });

  const add = useMutation({
    mutationFn: (input: Parameters<typeof DocumentsService.addComment>[2]) =>
      DocumentsService.addComment(projectId, name, input),
    meta: { disableToast: true },
    onSettled: refresh,
    onError: (error) =>
      displayApiErrorToast(error, t(I18nKey.DOCUMENTS$COMMENT_FAILED)),
  });
  const setResolved = useMutation({
    mutationFn: ({ id, resolved }: { id: string; resolved: boolean }) =>
      DocumentsService.setThreadResolved(projectId, name, id, resolved),
    meta: { disableToast: true },
    onSettled: refresh,
    onError: (error) =>
      displayApiErrorToast(error, t(I18nKey.DOCUMENTS$RESOLVE_FAILED)),
  });

  const open = threads.filter((thread) => !thread.resolved_at);
  const resolved = threads.filter((thread) => !!thread.resolved_at);
  const outdated = (thread: ArtifactThread) =>
    !!thread.anchor && (located ? !located.has(thread.id) : thread.outdated);
  const cards = (items: ArtifactThread[]) =>
    items.map((thread) => (
      <ThreadCard
        key={thread.id}
        thread={thread}
        outdated={!thread.resolved_at && outdated(thread)}
        active={thread.id === activeThreadId}
        canWrite={canWrite}
        onActivate={() => onActivate(thread.id)}
        onReply={(body) => add.mutateAsync({ body, parent_id: thread.id })}
        onSetResolved={(value) =>
          setResolved.mutate({ id: thread.id, resolved: value })
        }
        isPending={add.isPending || setResolved.isPending}
      />
    ));

  let hint: string | null = null;
  if (canWrite && !canComment) hint = t(I18nKey.DOCUMENTS$VIEWING_OLD_VERSION);
  else if (!open.length) {
    hint = canWrite
      ? t(I18nKey.DOCUMENTS$NO_COMMENTS)
      : t(I18nKey.DOCUMENTS$NO_COMMENTS_READ);
  }

  return (
    <aside
      data-testid="document-threads"
      aria-labelledby="document-threads-title"
      className="flex flex-col gap-3"
    >
      <h2
        id="document-threads-title"
        className="text-sm font-medium text-foreground"
      >
        {t(I18nKey.DOCUMENTS$COMMENTS)} · {open.length}
      </h2>
      {canWrite && canComment && selection ? (
        <div className="flex flex-col gap-1.5 rounded-lg border border-primary/60 p-2">
          <span className="text-xs text-muted">
            {t(I18nKey.DOCUMENTS$COMMENT_ON)}
          </span>
          <span className="line-clamp-3 border-l-2 border-primary/60 pl-2 text-xs italic text-foreground">
            {selection.anchor.quote}
          </span>
          <Composer
            key={`${selection.anchor.prefix}|${selection.anchor.quote}`}
            testId="document-comment-composer"
            placeholder={t(I18nKey.DOCUMENTS$COMMENT_PLACEHOLDER)}
            submitLabel={t(I18nKey.DOCUMENTS$COMMENT)}
            isPending={add.isPending}
            onSubmit={async (body) => {
              const created = await add.mutateAsync({
                body,
                version,
                anchor: selection.anchor,
              });
              onCommented();
              onActivate(created.id);
            }}
          />
        </div>
      ) : null}
      {hint ? <p className="text-xs text-muted">{hint}</p> : null}
      <ul className="flex flex-col gap-2">{cards(open)}</ul>
      {resolved.length ? (
        <button
          type="button"
          data-testid="document-show-resolved"
          className="w-fit text-xs text-muted hover:text-foreground"
          onClick={() => setShowResolved((value) => !value)}
        >
          {showResolved
            ? t(I18nKey.DOCUMENTS$HIDE_RESOLVED)
            : t(I18nKey.DOCUMENTS$SHOW_RESOLVED, { count: resolved.length })}
        </button>
      ) : null}
      {showResolved ? (
        <ul className="flex flex-col gap-2">{cards(resolved)}</ul>
      ) : null}
    </aside>
  );
}

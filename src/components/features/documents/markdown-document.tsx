import React from "react";
import { Extension } from "@tiptap/core";
import { EditorContent, useEditor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { Markdown } from "@tiptap/markdown";
import { TableKit } from "@tiptap/extension-table";
import { TaskItem, TaskList } from "@tiptap/extension-list";
import Image from "@tiptap/extension-image";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import type {
  ArtifactThread,
  CommentAnchor,
} from "#/api/projects-service/documents-service.api";
import { useColorTheme } from "#/hooks/use-color-theme";
import { COLOR_THEMES } from "#/themes/color-themes";
import {
  anchorForSelection,
  findAnchor,
  textIndex,
} from "#/utils/document-anchors";
import { cn } from "#/utils/utils";

const highlightKey = new PluginKey<DecorationSet>("commentHighlights");

/** Holds the comment highlights; the component replaces them by a meta. */
const CommentHighlights = Extension.create({
  name: "commentHighlights",
  addProseMirrorPlugins() {
    return [
      new Plugin<DecorationSet>({
        key: highlightKey,
        state: {
          init: () => DecorationSet.empty,
          apply: (tr, set) =>
            tr.getMeta(highlightKey) ?? set.map(tr.mapping, tr.doc),
        },
        props: {
          decorations: (state) => highlightKey.getState(state),
        },
      }),
    ];
  },
});

const HIGHLIGHT_CLASS =
  "cursor-pointer rounded-sm bg-primary/15 border-b-2 border-primary/50";
const ACTIVE_HIGHLIGHT_CLASS = "bg-primary/35";

function highlights(
  doc: ProseMirrorNode,
  threads: ArtifactThread[],
  activeId: string | null,
): { set: DecorationSet; found: Set<string> } {
  const index = textIndex(doc);
  const found = new Set<string>();
  const decorations: Decoration[] = [];
  for (const thread of threads) {
    if (thread.anchor) {
      const range = findAnchor(index, thread.anchor);
      if (range) {
        found.add(thread.id);
        decorations.push(
          Decoration.inline(range.from, range.to, {
            class: cn(
              HIGHLIGHT_CLASS,
              thread.id === activeId && ACTIVE_HIGHLIGHT_CLASS,
            ),
            "data-thread-id": thread.id,
          }),
        );
      }
    }
  }
  return { set: DecorationSet.create(doc, decorations), found };
}

export interface DocumentSelection {
  anchor: CommentAnchor;
}

/**
 * A Markdown artifact rendered read-only with Tiptap. The Markdown is parsed
 * here on every change and never stored in another form. Open threads are
 * highlighted where their quote is found; `onLocated` reports which ones
 * were, so the others show as outdated. A selection inside one block is
 * offered for a new comment through `onSelect`.
 */
export function MarkdownDocument({
  markdown,
  threads,
  activeThreadId,
  onSelectThread,
  onSelect,
  onLocated,
}: {
  markdown: string;
  threads: ArtifactThread[];
  activeThreadId: string | null;
  onSelectThread: (id: string) => void;
  onSelect?: (selection: DocumentSelection | null) => void;
  onLocated: (found: Set<string>) => void;
}) {
  const colorTheme = useColorTheme();
  const isLightTheme = COLOR_THEMES[colorTheme].appearance === "light";
  const editor = useEditor({
    editable: false,
    immediatelyRender: false,
    extensions: [
      StarterKit.configure({ link: { openOnClick: true } }),
      TableKit,
      // Prose styles a list item's paragraphs as blocks, which would put a
      // task's checkbox on its own line.
      TaskList.configure({ HTMLAttributes: { class: "list-none ps-0" } }),
      TaskItem.configure({
        nested: true,
        HTMLAttributes: { class: "flex items-baseline gap-2 [&_p]:my-0" },
      }),
      Image,
      Markdown,
      CommentHighlights,
    ],
    content: markdown,
    contentType: "markdown",
  });

  React.useEffect(() => {
    if (!editor) return;
    if (editor.getMarkdown() !== markdown) {
      editor.commands.setContent(markdown, {
        contentType: "markdown",
        emitUpdate: false,
      });
    }
  }, [editor, markdown]);

  const onLocatedRef = React.useRef(onLocated);
  onLocatedRef.current = onLocated;
  React.useEffect(() => {
    if (!editor) return;
    const { set, found } = highlights(
      editor.state.doc,
      threads.filter((t) => !t.resolved_at),
      activeThreadId,
    );
    editor.view.dispatch(editor.state.tr.setMeta(highlightKey, set));
    onLocatedRef.current(found);
  }, [editor, markdown, threads, activeThreadId]);

  const readSelection = () => {
    if (!editor || !onSelect) return;
    const selection = window.getSelection();
    if (!selection || selection.isCollapsed || !selection.rangeCount) {
      onSelect(null);
      return;
    }
    const range = selection.getRangeAt(0);
    const root = editor.view.dom;
    if (
      !root.contains(range.startContainer) ||
      !root.contains(range.endContainer)
    ) {
      return;
    }
    try {
      const from = editor.view.posAtDOM(
        range.startContainer,
        range.startOffset,
      );
      const to = editor.view.posAtDOM(range.endContainer, range.endOffset);
      const anchor = anchorForSelection(editor.state.doc, from, to);
      onSelect(anchor ? { anchor } : null);
    } catch {
      onSelect(null);
    }
  };

  return (
    // A click on a highlight opens its thread, which the thread list also
    // offers by keyboard.
    <div
      data-testid="markdown-document"
      className={cn(
        // Typography quotes inline code with backticks; the document shows
        // code as code, like the Markdown it came from, not wrapped in marks.
        "prose prose-sm max-w-none text-foreground prose-code:before:content-none prose-code:after:content-none",
        !isLightTheme && "prose-invert",
      )}
      onMouseUp={readSelection}
      onKeyUp={readSelection}
      onClick={(event) => {
        const target = (event.target as HTMLElement).closest<HTMLElement>(
          "[data-thread-id]",
        );
        const id = target?.dataset.threadId;
        if (id) onSelectThread(id);
      }}
    >
      <EditorContent editor={editor} />
    </div>
  );
}

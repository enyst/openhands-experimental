import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import type { CommentAnchor } from "#/api/projects-service/documents-service.api";

/** How much text around a quote an anchor keeps on each side. */
export const ANCHOR_CONTEXT_CHARS = 32;

/**
 * A document's rendered text, with a newline between blocks, and for each
 * character the document position it came from (-1 for a block break).
 * Comment anchors quote this text, never the Markdown.
 */
export interface TextIndex {
  text: string;
  positions: number[];
}

export function textIndex(doc: ProseMirrorNode): TextIndex {
  let text = "";
  const positions: number[] = [];
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true;
    if (text.length > 0) {
      text += "\n";
      positions.push(-1);
    }
    node.descendants((child, childPos) => {
      const start = pos + 1 + childPos;
      if (child.isText && child.text) {
        text += child.text;
        for (let i = 0; i < child.text.length; i += 1) {
          positions.push(start + i);
        }
      } else if (child.isLeaf) {
        text += "\n";
        positions.push(-1);
      }
      return false;
    });
    return false;
  });
  return { text, positions };
}

const escapeRegExp = (value: string) =>
  value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function rangeAt(
  index: TextIndex,
  start: number,
  length: number,
): { from: number; to: number } | null {
  const from = index.positions[start];
  const last = index.positions[start + length - 1];
  if (from === undefined || last === undefined || from < 0 || last < 0) {
    return null;
  }
  return { from, to: last + 1 };
}

/**
 * Where an anchor's quote is in a document: with its context first, then the
 * quote alone, then ignoring differences in whitespace. `null` means the
 * quoted text is gone, and the thread is outdated.
 */
export function findAnchor(
  index: TextIndex,
  anchor: CommentAnchor,
): { from: number; to: number } | null {
  const { text } = index;
  const withContext = text.indexOf(
    `${anchor.prefix}${anchor.quote}${anchor.suffix}`,
  );
  if (withContext >= 0) {
    return rangeAt(
      index,
      withContext + anchor.prefix.length,
      anchor.quote.length,
    );
  }
  const alone = text.indexOf(anchor.quote);
  if (alone >= 0) return rangeAt(index, alone, anchor.quote.length);
  const words = anchor.quote.trim().split(/\s+/).filter(Boolean);
  if (!words.length) return null;
  const match = new RegExp(words.map(escapeRegExp).join("\\s+")).exec(text);
  return match ? rangeAt(index, match.index, match[0].length) : null;
}

/**
 * An anchor for a selection, or `null` when it is empty or spans blocks: in
 * this stage a comment quotes text inside one paragraph, heading, list item
 * or table cell.
 */
export function anchorForSelection(
  doc: ProseMirrorNode,
  from: number,
  to: number,
): CommentAnchor | null {
  if (to <= from) return null;
  const $from = doc.resolve(from);
  const $to = doc.resolve(to);
  if (!$from.sameParent($to) || !$from.parent.isTextblock) return null;
  const quote = doc.textBetween(from, to, "\n");
  if (!quote.trim()) return null;
  const index = textIndex(doc);
  const start = index.positions.indexOf(from);
  const end = index.positions.indexOf(to - 1);
  if (start < 0 || end < 0) return null;
  return {
    quote,
    prefix: index.text.slice(Math.max(0, start - ANCHOR_CONTEXT_CHARS), start),
    suffix: index.text.slice(end + 1, end + 1 + ANCHOR_CONTEXT_CHARS),
  };
}

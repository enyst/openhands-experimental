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

function sharedEnd(a: string, b: string): number {
  let n = 0;
  while (
    n < a.length &&
    n < b.length &&
    a[a.length - 1 - n] === b[b.length - 1 - n]
  ) {
    n += 1;
  }
  return n;
}

function sharedStart(a: string, b: string): number {
  let n = 0;
  while (n < a.length && n < b.length && a[n] === b[n]) n += 1;
  return n;
}

/** Every place the quote is, exactly, else ignoring whitespace differences. */
function candidates(
  text: string,
  quote: string,
): { start: number; length: number }[] {
  const found: { start: number; length: number }[] = [];
  for (
    let at = text.indexOf(quote);
    at >= 0;
    at = text.indexOf(quote, at + 1)
  ) {
    found.push({ start: at, length: quote.length });
  }
  if (found.length) return found;
  const words = quote.trim().split(/\s+/).filter(Boolean);
  if (!words.length) return found;
  const pattern = new RegExp(words.map(escapeRegExp).join("\\s+"), "g");
  for (const match of text.matchAll(pattern)) {
    found.push({ start: match.index, length: match[0].length });
  }
  return found;
}

/**
 * Where an anchor's quote is in a document. With its whole context, in one
 * place only, it is that place; otherwise each place the quote is (ignoring whitespace changes
 * if it is not there exactly) is scored by how much of the context around it
 * survived, and the best one wins. `null` means the quote is gone, or is in
 * several places that the context cannot tell apart: the thread is then
 * outdated rather than shown on the wrong passage.
 */
export function findAnchor(
  index: TextIndex,
  anchor: CommentAnchor,
): { from: number; to: number } | null {
  const { text } = index;
  const whole = `${anchor.prefix}${anchor.quote}${anchor.suffix}`;
  const withContext = text.indexOf(whole);
  if (withContext >= 0) {
    // A copy of the passage with the same context is indistinguishable.
    if (text.indexOf(whole, withContext + 1) >= 0) return null;
    return rangeAt(
      index,
      withContext + anchor.prefix.length,
      anchor.quote.length,
    );
  }
  const found = candidates(text, anchor.quote);
  if (found.length === 1) {
    return rangeAt(index, found[0].start, found[0].length);
  }
  const scored = found
    .map((c) => ({
      ...c,
      score:
        sharedEnd(text.slice(0, c.start), anchor.prefix) +
        sharedStart(text.slice(c.start + c.length), anchor.suffix),
    }))
    .sort((a, b) => b.score - a.score);
  const [best, next] = scored;
  if (!best || best.score === 0 || next?.score === best.score) {
    return null;
  }
  return rangeAt(index, best.start, best.length);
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

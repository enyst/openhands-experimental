import { afterEach, describe, expect, it } from "vitest";
import { Editor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { Markdown } from "@tiptap/markdown";
import {
  anchorForSelection,
  findAnchor,
  textIndex,
} from "#/utils/document-anchors";

let editor: Editor | null = null;

const docOf = (markdown: string) => {
  editor = new Editor({
    extensions: [StarterKit, Markdown],
    content: markdown,
    contentType: "markdown",
  });
  return editor.state.doc;
};

afterEach(() => {
  editor?.destroy();
  editor = null;
});

describe("comment anchors", () => {
  it("quote rendered text, without Markdown markers", () => {
    const doc = docOf("# Plan\n\nShip **in May** this year.\n");
    const index = textIndex(doc);

    expect(index.text).toBe("Plan\nShip in May this year.");
    const range = findAnchor(index, {
      quote: "in May",
      prefix: "",
      suffix: "",
    });
    expect(range && doc.textBetween(range.from, range.to)).toBe("in May");
  });

  it("use the context to pick the right one of repeated quotes", () => {
    const doc = docOf("Fix it now.\n\nShip it now.\n");
    const range = findAnchor(textIndex(doc), {
      quote: "it now",
      prefix: "Ship ",
      suffix: ".",
    });

    expect(range && doc.textBetween(range.from - 5, range.to)).toBe(
      "Ship it now",
    );
  });

  it("find a quote whose whitespace changed, and nothing for a removed one", () => {
    const index = textIndex(docOf("Ship in\nMay.\n"));

    expect(
      findAnchor(index, { quote: "in May", prefix: "x", suffix: "y" }),
    ).not.toBeNull();
    expect(
      findAnchor(index, { quote: "in June", prefix: "", suffix: "" }),
    ).toBeNull();
  });

  it("are made from a selection inside one block only", () => {
    const doc = docOf("First block.\n\nSecond block.\n");
    // "block" in the first paragraph, which starts at position 1.
    const inside = anchorForSelection(doc, 7, 12);
    const across = anchorForSelection(doc, 7, 20);

    expect(inside).toEqual({
      quote: "block",
      prefix: "First ",
      suffix: ".\nSecond block.",
    });
    expect(across).toBeNull();
  });
});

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

  it("follow the surviving context when the whole context changed", () => {
    const v1 = docOf("Plan\n\nCheck the sunrise twice.\n");
    const v1Index = textIndex(v1);
    const start = v1Index.positions[v1Index.text.indexOf("sunrise")];
    const anchor = anchorForSelection(v1, start, start + "sunrise".length);
    editor?.destroy();
    const v2 = docOf(
      "Plan\n\nIgnore the sunrise here.\n\nCheck the sunrise twice!\n",
    );

    const range = anchor && findAnchor(textIndex(v2), anchor);

    expect(range && v2.textBetween(range.from - 10, range.to)).toBe(
      "Check the sunrise",
    );
  });

  it("find nothing when the context cannot tell repeated quotes apart", () => {
    const index = textIndex(docOf("A sunrise.\n\nA sunrise.\n"));

    expect(
      findAnchor(index, { quote: "sunrise", prefix: "x ", suffix: " y" }),
    ).toBeNull();
  });

  it("find nothing when a copy of the passage has the same context", () => {
    const passage = "Keep this passage short and plain, please.";
    const index = textIndex(
      docOf(`Copied section\n\n${passage}\n\nOriginal section\n\n${passage}\n`),
    );

    expect(
      findAnchor(index, {
        quote: "passage",
        prefix: "section\nKeep this ",
        suffix: " short and plain, please.",
      }),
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

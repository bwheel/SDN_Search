// Streaming XML → small subtrees. Only elements at the paths asked for are
// built into trees, one at a time, so memory stays flat on large files.
//
// Paths are slash-joined local names from the root, e.g.
// "sanctionsData/entities/entity". Tracking the full path matters: OFAC uses
// <name> both under <names> and inside <identityDocument>.

import { SaxesParser } from "saxes";

export type XmlNode = {
  tag: string;
  attrs: Record<string, string>;
  kids: XmlNode[];
  /** Direct text content only (not the text of child elements). */
  text: string;
};

const localName = (qname: string) => qname.slice(qname.indexOf(":") + 1);

/**
 * Yield each element whose path is in `paths` as a subtree, in document
 * order. Throws on malformed XML.
 */
export async function* streamSubtrees(
  chunks: AsyncIterable<string> | Iterable<string>,
  paths: ReadonlySet<string>,
): AsyncGenerator<{ path: string; node: XmlNode }> {
  const parser = new SaxesParser();
  const open: string[] = [];
  const building: XmlNode[] = [];
  let capturePath = "";
  let ready: { path: string; node: XmlNode }[] = [];

  parser.on("opentag", (tag) => {
    const name = localName(tag.name);
    open.push(name);
    if (building.length === 0) {
      const path = open.join("/");
      if (!paths.has(path)) return;
      capturePath = path;
    }
    const node: XmlNode = {
      tag: name,
      attrs: tag.attributes as Record<string, string>,
      kids: [],
      text: "",
    };
    building.at(-1)?.kids.push(node);
    building.push(node);
  });
  const onText = (t: string) => {
    const top = building.at(-1);
    if (top) top.text += t;
  };
  parser.on("text", onText);
  parser.on("cdata", onText);
  parser.on("closetag", () => {
    open.pop();
    const node = building.pop();
    if (node && building.length === 0) ready.push({ path: capturePath, node });
  });

  for await (const chunk of chunks) {
    parser.write(chunk);
    if (ready.length > 0) {
      const batch = ready;
      ready = [];
      yield* batch;
    }
  }
  parser.close();
  yield* ready;
}

// ── Navigation helpers ─────────────────────────────────────────────────────

export const kid = (n: XmlNode | undefined, tag: string): XmlNode | undefined =>
  n?.kids.find((k) => k.tag === tag);

export const kids = (n: XmlNode | undefined, tag: string): XmlNode[] =>
  n?.kids.filter((k) => k.tag === tag) ?? [];

/** Child element by slash-separated relative path, e.g. "generalInfo/remarks". */
export function at(n: XmlNode | undefined, path: string): XmlNode | undefined {
  let cur = n;
  for (const part of path.split("/")) cur = kid(cur, part);
  return cur;
}

/** All elements matching a relative path; the last step may repeat. */
export function all(n: XmlNode | undefined, path: string): XmlNode[] {
  const parts = path.split("/");
  const last = parts.pop() as string;
  return kids(parts.length ? at(n, parts.join("/")) : n, last);
}

/** Trimmed text of a node, with runs of whitespace collapsed to one space. */
export const textOf = (n: XmlNode | undefined): string =>
  n ? n.text.replace(/\s+/g, " ").trim() : "";

/** Trimmed text of the child at a relative path ("" if absent). */
export const txt = (n: XmlNode | undefined, path: string): string => textOf(at(n, path));

import { strFromU8, strToU8, unzipSync, zipSync, type Unzipped } from "fflate";

// A list that a Word or PowerPoint file leaves to its styles, written into its
// paragraphs, where officeparser looks for one.
//
// In Word a paragraph in the style "List Bullet" is a bullet because the style
// says so. On a slide the text under a title has bullets because the slide's
// layout, or its master, says so. Most lists people make are one or the other,
// and without this they come out as plain paragraphs.

/** Elements by their name without its prefix, which files may choose. */
const all = (from: Document | Element, name: string): Element[] => [...from.getElementsByTagNameNS("*", name)];
const child = (of: Element | null | undefined, name: string): Element | null => [...(of?.children ?? [])].find((c) => c.localName === name) ?? null;
/** An attribute by its name without a prefix. */
const attr = (of: Element | null | undefined, name: string): string | null => [...(of?.attributes ?? [])].find((a) => a.localName === name)?.value ?? null;

/** An element beside `like`, with its prefix and namespace. */
function make(like: Element, name: string, attrs: Record<string, string> = {}): Element {
  const prefix = like.prefix ? `${like.prefix}:` : "";
  const el = like.ownerDocument.createElementNS(like.namespaceURI, prefix + name);
  for (const [k, v] of Object.entries(attrs)) el.setAttributeNS(like.namespaceURI, prefix + k, v);
  return el;
}

/** One file's parts as XML, read once each, and the ones that were changed put back. */
function parts(files: Unzipped) {
  const read = new Map<string, Document | null>();
  return {
    get(path: string): Document | null {
      if (!read.has(path)) read.set(path, files[path] ? new DOMParser().parseFromString(strFromU8(files[path]), "application/xml") : null);
      return read.get(path) ?? null;
    },
    put(path: string) {
      const doc = read.get(path);
      if (doc) files[path] = strToU8(new XMLSerializer().serializeToString(doc));
    },
  };
}
type Parts = ReturnType<typeof parts>;

/** The file with its lists written out, or as it was given when it cannot be opened (a password): officeparser says why. */
export function withLists(bytes: Uint8Array, kind: "docx" | "pptx"): Uint8Array {
  try {
    const files = unzipSync(bytes);
    const xml = parts(files);
    if (kind === "docx") wordLists(xml);
    else for (const path of Object.keys(files)) if (/^ppt\/slides\/slide\d+\.xml$/.test(path)) slideLists(xml, path);
    return zipSync(files, { level: 0 });
  } catch {
    return bytes;
  }
}

// ---- Word ----------------------------------------------------------------

interface StyleList {
  numId: string;
  level: string;
}

/** The list each paragraph style puts its paragraphs in. */
function styleLists(styles: Document): Map<string, StyleList> {
  const byId = new Map(all(styles, "style").map((s) => [attr(s, "styleId") ?? "", s]));
  const out = new Map<string, StyleList>();
  for (const [id, style] of byId) {
    let numId: string | null = null;
    let level: string | null = null;
    let heading = false;
    const seen = new Set<Element>();
    for (let s: Element | undefined = style; s && !seen.has(s); s = byId.get(attr(child(s, "basedOn"), "val") ?? "")) {
      seen.add(s);
      const pPr = child(s, "pPr");
      const numPr = child(pPr, "numPr");
      numId ??= attr(child(numPr, "numId"), "val");
      level ??= attr(child(numPr, "ilvl"), "val");
      // A numbered heading is a heading.
      heading ||= child(pPr, "outlineLvl") !== null;
    }
    if (!numId || numId === "0" || heading) continue;
    // "List Bullet 2" is the second level of "List Bullet", though Word keeps it as a list of its own.
    const named = /^list (?:bullet|number) ([2-5])$/i.exec(attr(child(style, "name"), "val") ?? "");
    out.set(id, { numId, level: level ?? (named ? String(Number(named[1]) - 1) : "0") });
  }
  return out;
}

function wordLists(xml: Parts): void {
  const styles = xml.get("word/styles.xml");
  const body = xml.get("word/document.xml");
  if (!styles || !body) return;
  const lists = styleLists(styles);
  if (lists.size === 0) return;
  const numbering = xml.get("word/numbering.xml");
  const levels = new Set<string>();
  for (const pPr of all(body, "pPr")) {
    const style = child(pPr, "pStyle");
    const list = lists.get(attr(style, "val") ?? "");
    if (!style || !list || child(pPr, "numPr")) continue;
    const numPr = make(pPr, "numPr");
    numPr.append(make(pPr, "ilvl", { val: list.level }), make(pPr, "numId", { val: list.numId }));
    style.after(numPr);
    if (numbering && list.level !== "0" && !levels.has(list.numId)) {
      levels.add(list.numId);
      giveLevel(numbering, list);
    }
  }
  xml.put("word/document.xml");
  xml.put("word/numbering.xml");
}

/** "List Bullet 2" has one level of its own, the first. Put at the second, it needs the same bullet there. */
function giveLevel(numbering: Document, { numId, level }: StyleList): void {
  const num = all(numbering, "num").find((n) => attr(n, "numId") === numId);
  const abstractId = attr(child(num, "abstractNumId"), "val");
  const abstract = all(numbering, "abstractNum").find((a) => attr(a, "abstractNumId") === abstractId);
  const levels = [...(abstract?.children ?? [])].filter((c) => c.localName === "lvl");
  if (levels.length !== 1) return;
  const copy = levels[0].cloneNode(true) as Element;
  const ilvl = [...copy.attributes].find((a) => a.localName === "ilvl");
  if (ilvl) ilvl.value = level;
  levels[0].after(copy);
}

// ---- PowerPoint ----------------------------------------------------------

const BULLETS = ["buNone", "buChar", "buAutoNum", "buBlip"];
const bulletIn = (pPr: Element | null): Element | null => BULLETS.map((b) => child(pPr, b)).find((b) => b !== null) ?? null;

/** The part a part points to: a slide's layout, a layout's master. */
function related(xml: Parts, path: string, type: string): string | null {
  const rels = xml.get(path.replace(/([^/]+)$/, "_rels/$1.rels"));
  const rel = rels && all(rels, "Relationship").find((r) => attr(r, "Type")?.endsWith(`/${type}`));
  const target = attr(rel, "Target");
  return target ? new URL(target, `file:///${path}`).pathname.slice(1) : null;
}

/** The text boxes of a part that stand in a place its layout gives, with that place. */
const placed = (doc: Document | null): { sp: Element; ph: Element }[] =>
  doc ? all(doc, "sp").flatMap((sp) => all(sp, "ph").slice(0, 1).map((ph) => ({ sp, ph }))) : [];

/** Is it the text of a slide, and not its title, date, footer or number? */
const isBody = (ph: Element): boolean => ["body", "obj"].includes(attr(ph, "type") ?? "obj");

const listStyle = (sp: Element | undefined): Element | null => child(sp && child(sp, "txBody"), "lstStyle");

function slideLists(xml: Parts, path: string): void {
  const slide = xml.get(path);
  const bodies = placed(slide).filter(({ ph }) => isBody(ph));
  if (bodies.length === 0) return;
  const layoutPath = related(xml, path, "slideLayout");
  const layout = layoutPath ? xml.get(layoutPath) : null;
  const masterPath = layoutPath && related(xml, layoutPath, "slideMaster");
  const master = masterPath ? xml.get(masterPath) : null;
  const masterBody = placed(master).find(({ ph }) => attr(ph, "type") === "body")?.sp;
  const bodyStyle = master ? (all(master, "bodyStyle")[0] ?? null) : null;

  for (const { sp, ph } of bodies) {
    const idx = attr(ph, "idx");
    const inLayout = placed(layout).find((p) => attr(p.ph, "idx") === idx && isBody(p.ph))?.sp;
    // Nearest first: the first that says anything about a level's bullet decides.
    const styles = [listStyle(sp), listStyle(inLayout), listStyle(masterBody), bodyStyle];
    for (const p of all(sp, "p")) {
      let pPr = child(p, "pPr");
      if (bulletIn(pPr) || !all(p, "t").some((t) => t.textContent?.trim())) continue;
      const level = `lvl${Number(attr(pPr, "lvl") ?? 0) + 1}pPr`;
      const bullet = styles.map((s) => bulletIn(child(s, level))).find((b) => b !== null);
      if (!bullet || bullet.localName === "buNone") continue;
      if (!pPr) p.prepend((pPr = make(p, "pPr")));
      pPr.append(pPr.ownerDocument.importNode(bullet, true));
    }
  }
  xml.put(path);
}

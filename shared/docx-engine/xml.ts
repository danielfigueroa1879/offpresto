/**
 * Utilidades XML para WordprocessingML (.docx).
 * Funciona igual en el navegador y en Node (Netlify Functions) gracias a @xmldom/xmldom.
 */
import { DOMParser, XMLSerializer } from "@xmldom/xmldom";

export const W_NS = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
export const XML_NS = "http://www.w3.org/XML/1998/namespace";

// Tipos mínimos que usamos (xmldom expone una API DOM compatible).
export type XNode = any; // eslint-disable-line @typescript-eslint/no-explicit-any
export type XElement = any; // eslint-disable-line @typescript-eslint/no-explicit-any
export type XDocument = any; // eslint-disable-line @typescript-eslint/no-explicit-any

export const ELEMENT_NODE = 1;
export const TEXT_NODE = 3;

export function parseXml(xml: string): XDocument {
  const errors: string[] = [];
  const doc = new DOMParser({
    onError: (level: string, msg: string) => {
      if (level !== "warning") errors.push(msg);
    },
  }).parseFromString(xml, "text/xml");
  if (errors.length) throw new Error(`XML inválido: ${errors[0]}`);
  return doc;
}

export function serializeXml(doc: XDocument): string {
  return new XMLSerializer().serializeToString(doc);
}

export function isW(node: XNode, localName: string): boolean {
  return node?.nodeType === ELEMENT_NODE && node.namespaceURI === W_NS && node.localName === localName;
}

export function childElements(el: XElement): XElement[] {
  const out: XElement[] = [];
  for (let n = el.firstChild; n; n = n.nextSibling) if (n.nodeType === ELEMENT_NODE) out.push(n);
  return out;
}

export function firstW(el: XElement, localName: string): XElement | null {
  for (const c of childElements(el)) if (isW(c, localName)) return c;
  return null;
}

export function wAttr(el: XElement, localName: string): string | null {
  if (!el) return null;
  const v = el.getAttributeNS(W_NS, localName);
  return v === "" ? (el.hasAttributeNS(W_NS, localName) ? "" : null) : v;
}

/** Elemento ancestro más cercano con ese nombre w:*. */
export function closestW(node: XNode, localName: string): XElement | null {
  for (let n = node?.parentNode; n; n = n.parentNode) if (isW(n, localName)) return n;
  return null;
}

/**
 * Serialización canónica de un elemento: atributos ordenados, sin espacios
 * entre etiquetas, ignorando xml:space (que docxtemplater/Word añaden a voluntad).
 */
export function canonical(el: XElement | null, skip?: (child: XElement) => "drop" | "keep"): string {
  if (!el) return "";
  const parts: string[] = [];
  const walk = (node: XElement) => {
    const attrs: string[] = [];
    for (let i = 0; i < node.attributes.length; i++) {
      const a = node.attributes[i];
      if (a.namespaceURI === XML_NS && a.localName === "space") continue;
      if (a.name === "xmlns" || a.name.startsWith("xmlns:")) continue;
      attrs.push(`${a.namespaceURI ?? ""}|${a.localName}=${a.value}`);
    }
    attrs.sort();
    parts.push(`<${node.namespaceURI ?? ""}|${node.localName}${attrs.length ? " " + attrs.join(" ") : ""}>`);
    for (let c = node.firstChild; c; c = c.nextSibling) {
      if (c.nodeType === ELEMENT_NODE) {
        if (skip && skip(c) === "drop") continue;
        walk(c);
      } else if (c.nodeType === TEXT_NODE || c.nodeType === 4 /* CDATA */) {
        const t = c.data as string;
        if (t.trim() !== "" || isW(node, "t") || isW(node, "instrText")) parts.push(escapeText(t));
      }
    }
    parts.push(`</${node.localName}>`);
  };
  walk(el);
  return parts.join("");
}

function escapeText(t: string): string {
  return t.replace(/&/g, "&amp;").replace(/</g, "&lt;");
}

/** Descripción legible de un w:rPr (para reportar diferencias al usuario). */
export function describeRunProps(rPr: XElement | null): string {
  if (!rPr) return "formato heredado del estilo";
  const bits: string[] = [];
  const fonts = firstW(rPr, "rFonts");
  if (fonts) {
    const f = wAttr(fonts, "ascii") ?? wAttr(fonts, "hAnsi") ?? wAttr(fonts, "cs");
    if (f) bits.push(`fuente ${f}`);
  }
  const sz = firstW(rPr, "sz");
  if (sz) bits.push(`tamaño ${Number(wAttr(sz, "val")) / 2} pt`);
  const flag = (n: string, label: string) => {
    const e = firstW(rPr, n);
    if (e) {
      const v = wAttr(e, "val");
      if (v === null || !["0", "false", "none"].includes(v)) bits.push(label);
    }
  };
  flag("b", "negrita");
  flag("i", "cursiva");
  flag("u", "subrayado");
  flag("caps", "mayúsculas");
  flag("strike", "tachado");
  const color = firstW(rPr, "color");
  if (color) bits.push(`color #${wAttr(color, "val")}`);
  const hl = firstW(rPr, "highlight");
  if (hl) bits.push(`resaltado ${wAttr(hl, "val")}`);
  return bits.length ? bits.join(", ") : "sin formato directo";
}

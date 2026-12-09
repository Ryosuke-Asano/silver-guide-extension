import { parseHTML } from "linkedom";

/**
 * 取得した HTML から、構造化の材料（フォーム項目と、画面に見える本文）を取り出す。
 * ここでは推測で要件を足さない。項目名・必須表示・選択肢・注意書きは、ページの文言そのものを持つ。
 * ガイドのスキーマへの変換（どの項目を本人に尋ねるか、条件、必要書類）は、この結果をもとに人や LLM が行う。
 */

export type ControlKind =
  | "text"
  | "password"
  | "email"
  | "tel"
  | "number"
  | "date"
  | "textarea"
  | "select"
  | "radio"
  | "checkbox"
  | "file";

export interface ExtractedField {
  /** フォームの name（複数の入力欄に分かれている場合は最初の欄）。 */
  name: string;
  control: ControlKind;
  /** 項目名（【必須】などの印を除いたもの）。 */
  label: string;
  /** ページ上の表記そのまま。根拠の照合に使う。 */
  rawLabel: string;
  /** yes：【必須】等の明示／conditional：【在勤・在学の方は必須】のような条件付き／no：表示なし */
  required: "yes" | "conditional" | "no";
  requiredNote: string | null;
  maxLength: number | null;
  options: Array<{ value: string; label: string }>;
  /** 項目の後に続く「※」の注意書き。 */
  notes: string[];
  /** 電話番号の市外局番・局番のように、1項目が複数の入力欄に分かれているときの name。 */
  parts: string[];
  /** パスワード等。Silver Guide は本人に尋ねず、条件の案内だけにする。 */
  sensitive: boolean;
  /** 最初は隠れていて、選択に応じて表示される欄（在勤・在学を選んだときだけ出る欄など）。 */
  initiallyHidden: boolean;
}

export interface ExtractedForm {
  name: string | null;
  action: string | null;
  method: string;
  fields: ExtractedField[];
}

export interface PageExtraction {
  title: string;
  /** 画面に見える本文（行ごと）。原文根拠の照合用スナップショットに使う。 */
  text: string;
  forms: ExtractedForm[];
  links: Array<{ text: string; href: string }>;
}

type Node = { nodeType: number; nodeName: string; textContent: string | null; childNodes: ArrayLike<Node> };
type Element = Node & {
  tagName: string;
  getAttribute(name: string): string | null;
  hasAttribute(name: string): boolean;
  querySelectorAll(sel: string): ArrayLike<Element>;
};

const SKIP = new Set(["SCRIPT", "STYLE", "TEMPLATE", "HEAD", "IFRAME", "SVG"]);
const BLOCK = new Set([
  "ADDRESS", "ARTICLE", "ASIDE", "BLOCKQUOTE", "BR", "DD", "DIV", "DL", "DT", "FIELDSET", "FIGCAPTION", "FIGURE",
  "FOOTER", "FORM", "H1", "H2", "H3", "H4", "H5", "H6", "HEADER", "HR", "LEGEND", "LI", "MAIN", "NAV", "OL", "P",
  "PRE", "SECTION", "TABLE", "TBODY", "TD", "TH", "THEAD", "TR", "UL", "LABEL", "OPTION", "SELECT", "BUTTON",
]);

const clean = (s: string) => s.replace(/ /g, " ").replace(/[ \t\r\f\v]+/g, " ").trim();

const isHidden = (el: Element) => {
  const style = (el.getAttribute("style") ?? "").replace(/\s+/g, "").toLowerCase();
  return el.hasAttribute("hidden") || style.includes("display:none") || style.includes("visibility:hidden");
};

/**
 * 隠れた要素の扱い。
 * - 行やブロック（tr・div など）が隠れている：選択に応じて表示される条件付きの部分なので、読む（印を付ける）
 * - 入力欄そのものや小さな囲み（span など）が隠れている：補助用の欄なので読まない
 */
const HIDDEN_SECTION = new Set(["TR", "TBODY", "TABLE", "DIV", "DD", "DT", "DL", "FIELDSET", "P", "LI", "UL", "OL", "SECTION"]);
const skipHidden = (el: Element) => isHidden(el) && !HIDDEN_SECTION.has(el.tagName);

/** 画面に見える本文を行ごとに取り出す。 */
function visibleLines(root: Node): string[] {
  const lines: string[] = [];
  let current = "";
  const flush = () => {
    const t = clean(current);
    if (t && t !== "-->" && t !== "<!--") lines.push(t);
    current = "";
  };
  const walk = (node: Node) => {
    if (node.nodeType === 3) {
      current += node.textContent ?? "";
      return;
    }
    if (node.nodeType !== 1) return;
    const el = node as Element;
    if (SKIP.has(el.tagName) || skipHidden(el)) return;
    const block = BLOCK.has(el.tagName);
    if (block) flush();
    for (const child of Array.from(el.childNodes)) walk(child);
    if (block) flush();
  };
  walk(root);
  flush();
  return lines;
}

type Token = { kind: "text"; text: string } | { kind: "control"; el: Element; hidden: boolean };

/** フォーム内を文書の順番に読み、文字と入力欄の並びにする。 */
function tokenize(form: Element): Token[] {
  const tokens: Token[] = [];
  let current = "";
  const flush = () => {
    const t = clean(current);
    if (t) tokens.push({ kind: "text", text: t });
    current = "";
  };
  const walk = (node: Node, hiddenSection: boolean) => {
    if (node.nodeType === 3) {
      current += node.textContent ?? "";
      return;
    }
    if (node.nodeType !== 1) return;
    const el = node as Element;
    if (SKIP.has(el.tagName) || skipHidden(el)) return;
    const inHidden = hiddenSection || isHidden(el);
    if (el.tagName === "INPUT" || el.tagName === "SELECT" || el.tagName === "TEXTAREA") {
      flush();
      tokens.push({ kind: "control", el, hidden: inHidden });
      return; // <select> の中の <option> は入力欄側で読む
    }
    if (el.tagName === "BUTTON") return;
    const block = BLOCK.has(el.tagName);
    if (block) flush();
    for (const child of Array.from(el.childNodes)) walk(child, inHidden);
    if (block) flush();
  };
  walk(form, false);
  flush();
  return tokens;
}

const IGNORED_INPUTS = new Set(["hidden", "submit", "button", "reset", "image"]);
const SEPARATOR = /^[-－ー〜~・/年月日時分]$/;

function controlKind(el: Element): ControlKind | null {
  if (el.tagName === "SELECT") return "select";
  if (el.tagName === "TEXTAREA") return "textarea";
  const type = (el.getAttribute("type") ?? "text").toLowerCase();
  if (IGNORED_INPUTS.has(type)) return null;
  const known: ControlKind[] = ["password", "email", "tel", "number", "date", "radio", "checkbox", "file"];
  return (known as string[]).includes(type) ? (type as ControlKind) : "text";
}

/**
 * 項目名と必須の印を読む。印は項目名と別の行にあることがある（「【必須】本人確認書類」の下に「本人確認書類」）。
 * 項目名は最後の行、根拠に使う原文は印のある行（なければ最後の行）。
 */
function parseLabel(lines: string[], fallback: string): Pick<ExtractedField, "label" | "rawLabel" | "required" | "requiredNote"> {
  const last = lines.at(-1) ?? fallback;
  const marked = [...lines].reverse().find((l) => /【[^】]*必須[^】]*】/.test(l));
  const label = clean(last.replace(/【[^】]*】/g, "")) || last;
  if (!marked) return { label, rawLabel: last, required: "no", requiredNote: null };
  const mark = /【([^】]*必須[^】]*)】/.exec(marked)![1]!;
  const markedLabel = clean(marked.replace(/【[^】]*】/g, ""));
  return {
    label: markedLabel || label,
    rawLabel: marked,
    required: mark === "必須" ? "yes" : "conditional",
    requiredNote: mark === "必須" ? null : mark,
  };
}

function extractFields(form: Element): ExtractedField[] {
  const fields: ExtractedField[] = [];
  const byRadioName = new Map<string, ExtractedField>();
  let pendingText: string[] = []; // 前の項目の後から今の入力欄までの文字
  let lastRadio: ExtractedField | null = null;

  for (const token of tokenize(form)) {
    if (token.kind === "text") {
      // 「※」は直前の項目の注意書き。ラジオの直後の文字は選択肢の名前。
      if (token.text.startsWith("※") && fields.length > 0 && pendingText.length === 0) {
        fields[fields.length - 1]!.notes.push(token.text);
        continue;
      }
      if (lastRadio && lastRadio.options.length > 0 && lastRadio.options.at(-1)!.label === "") {
        lastRadio.options.at(-1)!.label = token.text;
        continue;
      }
      pendingText.push(token.text);
      continue;
    }

    const el = token.el;
    const kind = controlKind(el);
    const name = el.getAttribute("name") ?? "";
    if (!kind || !name) continue;
    const sensitive = kind === "password";

    if (kind === "radio" || kind === "checkbox") {
      const existing = byRadioName.get(name);
      if (existing) {
        existing.options.push({ value: el.getAttribute("value") ?? "", label: "" });
        lastRadio = existing;
        pendingText = [];
        continue;
      }
    }

    const labelText = pendingText.filter((t) => !SEPARATOR.test(t));
    const previous = fields.at(-1);
    // ラベルの文字がなく区切り記号だけなら、直前の項目の続き（電話番号の分割欄、年・月・日など）。
    if (labelText.length === 0 && previous && kind !== "radio" && kind !== "checkbox" && previous.control !== "radio") {
      previous.parts.push(name);
      pendingText = [];
      lastRadio = null;
      continue;
    }

    const parsed = parseLabel(labelText.slice(-2), name);
    const maxAttr = Number(el.getAttribute("maxlength"));
    const field: ExtractedField = {
      name,
      control: kind,
      ...parsed,
      ...(el.hasAttribute("required") || el.getAttribute("aria-required") === "true"
        ? { required: "yes" as const }
        : {}),
      maxLength: Number.isFinite(maxAttr) && maxAttr > 0 ? maxAttr : null,
      options:
        kind === "select"
          ? Array.from(el.querySelectorAll("option")).map((o) => ({
              value: o.getAttribute("value") ?? clean(o.textContent ?? ""),
              label: clean(o.textContent ?? ""),
            }))
          : kind === "radio" || kind === "checkbox"
            ? [{ value: el.getAttribute("value") ?? "", label: "" }]
            : [],
      notes: [],
      parts: [],
      sensitive: sensitive || /パスワード|暗証番号|password/i.test(parsed.rawLabel),
      initiallyHidden: token.hidden,
    };
    fields.push(field);
    if (kind === "radio" || kind === "checkbox") {
      byRadioName.set(name, field);
      lastRadio = field;
    } else {
      lastRadio = null;
    }
    pendingText = [];
  }
  return fields;
}

export function extractPage(html: string, baseUrl: string): PageExtraction {
  const { document } = parseHTML(html) as unknown as { document: Element & { title: string; body: Node } };
  const root = (document.body ?? document) as Node;
  const links = Array.from(document.querySelectorAll("a[href]"))
    .map((a) => {
      let href = a.getAttribute("href") ?? "";
      try {
        href = new URL(href, baseUrl).toString();
      } catch {
        // 解釈できないURLはそのまま
      }
      return { text: clean(a.textContent ?? ""), href };
    })
    .filter((l) => l.text.length > 0 && !l.href.startsWith("javascript:"));
  return {
    title: clean(document.title ?? ""),
    text: visibleLines(root).join("\n"),
    forms: Array.from(document.querySelectorAll("form")).map((form) => ({
      name: form.getAttribute("name"),
      action: form.getAttribute("action"),
      method: (form.getAttribute("method") ?? "get").toLowerCase(),
      fields: extractFields(form),
    })),
    links,
  };
}

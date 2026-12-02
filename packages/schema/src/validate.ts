import { conditionLeaves, referencedFields, type Condition } from "./condition.ts";
import { GuideSchema, type Evidence, type Field, type GuideDefinition } from "./guide.ts";

export type FindingCode =
  | "schema_invalid"
  | "duplicate_id"
  | "ref_missing"
  | "forward_ref"
  | "cycle"
  | "type_mismatch"
  | "evidence_source_missing"
  | "evidence_not_found"
  | "evidence_unverified"
  | "term_missing"
  | "required_unknown"
  | "optional_unknown"
  | "fictional_mismatch";

export interface ValidationFinding {
  code: FindingCode;
  /** error は公開を止める。warning は人間の確認対象。 */
  severity: "error" | "warning";
  path: string;
  message: string;
}

export interface ValidationResult {
  /** error が1件もなければ true。人間の承認の代わりにはならない。 */
  publishable: boolean;
  guide: GuideDefinition | null;
  findings: ValidationFinding[];
}

export interface ValidateOptions {
  /** sourceId ごとの取得スナップショット本文。与えられたソースは引用の存在を照合する。 */
  snapshots?: Readonly<Record<string, string>>;
}

/**
 * 公開前の静的検査。構文・参照・循環・型・根拠・未解決事項・架空表示を確認する。
 * 原文引用の一致は意味の正しさや抜け漏れを保証しない（GS照合と人間承認が別に必要）。
 */
export function validateGuide(input: unknown, options: ValidateOptions = {}): ValidationResult {
  const parsed = GuideSchema.safeParse(input);
  if (!parsed.success) {
    return {
      publishable: false,
      guide: null,
      findings: parsed.error.issues.map((issue) => ({
        code: "schema_invalid",
        severity: "error",
        path: formatPath(issue.path),
        message: issue.message,
      })),
    };
  }

  const guide = parsed.data;
  const findings: ValidationFinding[] = [];
  const add = (code: FindingCode, severity: ValidationFinding["severity"], path: string, message: string) =>
    findings.push({ code, severity, path, message });

  // --- ID の重複（種類ごと）
  const checkDuplicates = (name: string, ids: string[]) => {
    const seen = new Set<string>();
    ids.forEach((id, i) => {
      if (seen.has(id)) add("duplicate_id", "error", `${name}[${i}].id`, `duplicate id "${id}"`);
      seen.add(id);
    });
  };
  checkDuplicates("sources", guide.sources.map((s) => s.id));
  checkDuplicates("fields", guide.fields.map((f) => f.id));
  checkDuplicates("documents", guide.documents.map((d) => d.id));
  checkDuplicates("nextActions", guide.nextActions.map((a) => a.id));
  checkDuplicates("terms", guide.terms.map((t) => t.id));
  checkDuplicates("contacts", guide.contacts.map((c) => c.id));
  guide.fields.forEach((f, i) => {
    if (f.input.type === "choice") {
      checkDuplicates(`fields[${i}].input.options`, f.input.options.map((o) => o.value));
    }
    if (f.input.type === "number" && f.input.min > f.input.max) {
      add("type_mismatch", "error", `fields[${i}].input`, "number min must not exceed max");
    }
  });

  // --- 条件の参照・順序・型
  const fieldIndex = new Map(guide.fields.map((f, i) => [f.id, i] as const));
  const fieldById = new Map(guide.fields.map((f) => [f.id, f] as const));

  const checkCondition = (cond: Condition, path: string, ownerIndex: number | null) => {
    for (const ref of referencedFields(cond)) {
      const idx = fieldIndex.get(ref);
      if (idx === undefined) {
        add("ref_missing", "error", path, `condition references unknown field "${ref}"`);
      } else if (ownerIndex !== null && idx === ownerIndex) {
        add("cycle", "error", path, `field "${ref}" depends on itself`);
      } else if (ownerIndex !== null && idx > ownerIndex) {
        add("forward_ref", "error", path, `condition references "${ref}", which is asked later`);
      }
    }
    for (const leaf of conditionLeaves(cond)) {
      const target = fieldById.get(leaf.field);
      if (!target) continue;
      const values = leaf.op === "eq" ? [leaf.value] : leaf.values;
      const problem = conditionTypeProblem(target, values);
      if (problem) add("type_mismatch", "error", path, problem);
    }
  };

  guide.fields.forEach((f, i) => {
    if (f.appliesWhen) checkCondition(f.appliesWhen, `fields[${i}].appliesWhen`, i);
  });
  guide.documents.forEach((d, i) => {
    if (d.appliesWhen) checkCondition(d.appliesWhen, `documents[${i}].appliesWhen`, null);
  });
  guide.nextActions.forEach((a, i) => {
    if (a.appliesWhen) checkCondition(a.appliesWhen, `nextActions[${i}].appliesWhen`, null);
  });

  for (const cyclePath of findCycles(guide.fields)) {
    add("cycle", "error", "fields", `dependency cycle: ${cyclePath.join(" -> ")}`);
  }

  // --- 用語の参照
  const termIds = new Set(guide.terms.map((t) => t.id));
  guide.fields.forEach((f, i) => {
    (f.terms ?? []).forEach((t, j) => {
      if (!termIds.has(t)) add("term_missing", "error", `fields[${i}].terms[${j}]`, `unknown term "${t}"`);
    });
  });

  // --- 原文根拠
  const sourceIds = new Set(guide.sources.map((s) => s.id));
  const snapshots = options.snapshots ?? {};
  const unverifiedSources = new Set<string>();
  const checkEvidence = (list: Evidence[], path: string) => {
    list.forEach((ev, j) => {
      const p = `${path}.evidence[${j}]`;
      if (!sourceIds.has(ev.sourceId)) {
        add("evidence_source_missing", "error", p, `unknown source "${ev.sourceId}"`);
        return;
      }
      const snapshot = snapshots[ev.sourceId];
      if (snapshot === undefined) {
        unverifiedSources.add(ev.sourceId);
        return;
      }
      if (!normalizeText(snapshot).includes(normalizeText(ev.quote))) {
        add("evidence_not_found", "error", p, `quote not found in snapshot of "${ev.sourceId}"`);
      }
    });
  };
  guide.fields.forEach((f, i) => checkEvidence(f.evidence, `fields[${i}]`));
  guide.documents.forEach((d, i) => checkEvidence(d.evidence, `documents[${i}]`));
  guide.nextActions.forEach((a, i) => checkEvidence(a.evidence, `nextActions[${i}]`));
  guide.contacts.forEach((c, i) => checkEvidence(c.evidence, `contacts[${i}]`));
  for (const id of unverifiedSources) {
    add("evidence_unverified", "warning", "sources", `no snapshot given for "${id}"; quotes were not checked`);
  }

  // --- 未解決事項
  guide.unresolved.forEach((u, i) => {
    if (u.required) add("required_unknown", "error", `unresolved[${i}]`, `required item unresolved: ${u.target}`);
    else add("optional_unknown", "warning", `unresolved[${i}]`, `optional item unresolved: ${u.target}`);
  });

  // --- 架空の手続きを実在と見せない／実在の手続きに架空URLを使わない
  guide.sources.forEach((s, i) => {
    const fictionalHost = isFictionalHost(s.url);
    if (guide.fictional && !fictionalHost) {
      add("fictional_mismatch", "error", `sources[${i}].url`, "fictional guides must use a .invalid host");
    }
    if (!guide.fictional && fictionalHost) {
      add("fictional_mismatch", "error", `sources[${i}].url`, "a real guide cannot cite a .invalid host");
    }
  });

  return {
    publishable: !findings.some((f) => f.severity === "error"),
    guide,
    findings,
  };
}

function conditionTypeProblem(target: Field, values: unknown[]): string | null {
  const input = target.input;
  switch (input.type) {
    case "choice": {
      const allowed = new Set(input.options.map((o) => o.value));
      const bad = values.filter((v) => typeof v !== "string" || !allowed.has(v));
      return bad.length ? `"${target.id}" has no option ${bad.map((b) => JSON.stringify(b)).join(", ")}` : null;
    }
    case "boolean":
      return values.every((v) => typeof v === "boolean") ? null : `"${target.id}" is boolean`;
    case "number":
      return values.every((v) => typeof v === "number") ? null : `"${target.id}" is a number`;
    case "date":
    case "text":
      return `conditions on ${input.type} field "${target.id}" are not supported`;
  }
}

function findCycles(fields: Field[]): string[][] {
  const deps = new Map(fields.map((f) => [f.id, f.appliesWhen ? referencedFields(f.appliesWhen) : []] as const));
  const state = new Map<string, "visiting" | "done">();
  const cycles: string[][] = [];
  const visit = (id: string, stack: string[]) => {
    const s = state.get(id);
    if (s === "done") return;
    if (s === "visiting") {
      const start = stack.indexOf(id);
      const cycle = [...stack.slice(start), id];
      if (cycle.length > 2) cycles.push(cycle); // 自己参照は別途報告済み
      return;
    }
    state.set(id, "visiting");
    for (const d of deps.get(id) ?? []) if (deps.has(d)) visit(d, [...stack, id]);
    state.set(id, "done");
  };
  for (const f of fields) visit(f.id, []);
  return cycles;
}

function isFictionalHost(url: string): boolean {
  try {
    return new URL(url).hostname.endsWith(".invalid");
  } catch {
    return false;
  }
}

/** 空白の違いだけを吸収して引用を照合する（文言の言い換えは一致とみなさない）。 */
export function normalizeText(text: string): string {
  return text.normalize("NFKC").replace(/\s+/g, "");
}

function formatPath(path: PropertyKey[]): string {
  return path
    .map((p, i) => (typeof p === "number" ? `[${p}]` : i === 0 ? String(p) : `.${String(p)}`))
    .join("");
}

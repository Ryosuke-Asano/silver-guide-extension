import type { GoldenStandard } from "./format.ts";

export interface KappaReport {
  /** 項目の出現与否についての Cohen's κ（2名の独立作成の一致度） */
  kappa: number;
  /** 単純一致率 po */
  agreement: number;
  /** 2名のうちどちらかだけが書いた項目ラベル */
  onlyInA: string[];
  onlyInB: string[];
  /** 両方が書いた項目数 */
  shared: number;
  /** ラベルの和集合の大きさ */
  total: number;
}

/**
 * 2つのGS（協議前の独立作成）の一致率を出す（詳細版 §12.2:一致率（κ）を報告する）。
 * 項目の「ある／ない」についての Cohen's κ。ラベルの完全一致で照合する。
 * κ = (po - pe) / (1 - pe)、pe が1のときは1とみなす。
 */
export function compareGoldenStandards(a: GoldenStandard, b: GoldenStandard): KappaReport {
  const labelsA = new Set(a.fields.map((field) => field.label.trim()));
  const labelsB = new Set(b.fields.map((field) => field.label.trim()));
  const all = [...new Set([...labelsA, ...labelsB])];
  const total = all.length;
  if (total === 0) return { kappa: 1, agreement: 1, onlyInA: [], onlyInB: [], shared: 0, total: 0 };

  let both = 0;
  let onlyA = 0;
  let onlyB = 0;
  const onlyInA: string[] = [];
  const onlyInB: string[] = [];
  for (const label of all) {
    const inA = labelsA.has(label);
    const inB = labelsB.has(label);
    if (inA && inB) both += 1;
    else if (inA) {
      onlyA += 1;
      onlyInA.push(label);
    } else {
      onlyB += 1;
      onlyInB.push(label);
    }
  }
  // 和集合を母集団とする（項目検出の一致率の定法）。「両方無い」は母集団に含まれない。
  const agreement = both / total;
  const pA = labelsA.size / total;
  const pB = labelsB.size / total;
  const pe = pA * pB + (1 - pA) * (1 - pB);
  const kappa = pe >= 1 ? 1 : (agreement - pe) / (1 - pe);
  return { kappa, agreement, onlyInA, onlyInB, shared: both, total };
}

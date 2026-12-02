// 試験専用の最小ガイド（index.ts からは公開しない）。
import type { GuideDefinition } from "./guide.ts";

export const minimalGuide = (): GuideDefinition => ({
  schemaVersion: 1,
  guideId: "dev_minimal",
  title: "最小手続き",
  plainTitle: "最小の手続き",
  summary: "試験用",
  fictional: true,
  sources: [
    {
      id: "src",
      title: "架空ページ",
      url: "https://example.invalid/page",
      kind: "form",
      fetchedAt: "2026-12-01T09:00:00+09:00",
      checkedOn: "2026-12-01",
      snapshotSha256: "0".repeat(64),
    },
  ],
  fields: [
    {
      id: "who",
      label: "申請者",
      question: "どなたが行きますか？",
      input: {
        type: "choice",
        options: [
          { value: "self", label: "本人" },
          { value: "agent", label: "代理人" },
        ],
      },
      required: true,
      personal: false,
      evidence: [{ sourceId: "src", quote: "原文" }],
    },
  ],
  documents: [],
  nextActions: [],
  terms: [],
  contacts: [],
  unresolved: [],
});

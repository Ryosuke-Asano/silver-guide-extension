/**
 * 開発用の架空ガイド。実在の手続きの代わりにはならず、ライブ変換の証拠にもならない。
 */
import type { GuideDefinition } from "@silver-guide/schema";
import { SAKURA_CERTIFICATE, SAKURA_CERTIFICATE_SNAPSHOT } from "./sakura-certificate.ts";
import { SAKURA_MOVING, SAKURA_MOVING_SNAPSHOT } from "./sakura-moving.ts";

export { SAKURA_CERTIFICATE, SAKURA_CERTIFICATE_SNAPSHOT, SAKURA_MOVING, SAKURA_MOVING_SNAPSHOT };

export interface DevGuideFixture {
  guide: GuideDefinition;
  /** sourceId ごとの架空スナップショット本文。 */
  snapshots: Record<string, string>;
}

export const DEV_GUIDES: readonly DevGuideFixture[] = [
  { guide: SAKURA_MOVING, snapshots: { sakura_moving_page: SAKURA_MOVING_SNAPSHOT } },
  { guide: SAKURA_CERTIFICATE, snapshots: { sakura_certificate_page: SAKURA_CERTIFICATE_SNAPSHOT } },
];

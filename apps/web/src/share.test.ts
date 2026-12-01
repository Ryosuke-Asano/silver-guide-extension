import { describe, expect, it } from "vitest";
import { buildShareText, defaultMessage, lineShareUrl } from "./share.ts";

describe("share text", () => {
  it("uses a gentle default message without pressure", () => {
    const m = defaultMessage("引っ越してきたときの届け");
    expect(m).toBe(
      "引っ越してきたときの届けの手続きが必要かもしれないので、確認してみてね。LINEで必要なものを一緒に確認できるよ。無理に今やらなくても大丈夫。",
    );
  });

  it("drops the fictional suffix from the default message only", () => {
    expect(defaultMessage("住民票の写しをもらう（開発用・架空）")).toMatch(/^住民票の写しをもらうの手続き/);
  });

  it("adds the optional reason, the procedure name and the guide URL", () => {
    const text = buildShareText({
      message: " 確認してみてね。 ",
      reason: "来月引っ越すから",
      plainTitle: "引っ越してきたときの届け",
      url: "https://silver-guide.example/p/abcdefgh23",
    });
    expect(text).toBe(
      "確認してみてね。\n理由：来月引っ越すから\n［引っ越してきたときの届け］\nhttps://silver-guide.example/p/abcdefgh23",
    );
  });

  it("omits an empty reason", () => {
    const text = buildShareText({ message: "見てね", reason: "  ", plainTitle: "届け", url: "https://x.example/p/a" });
    expect(text).not.toContain("理由");
  });

  it("encodes the LINE share URL", () => {
    expect(lineShareUrl("見て\nhttps://x.example/p/a?b=1&c")).toBe(
      "https://line.me/R/share?text=%E8%A6%8B%E3%81%A6%0Ahttps%3A%2F%2Fx.example%2Fp%2Fa%3Fb%3D1%26c",
    );
  });
});

import { describe, expect, it } from "vitest";
import { extractPage } from "./extract.ts";

/** 実際の自治体フォームによくある書き方をまねた、架空の申請フォーム。 */
const FORM = `<!doctype html><html><head><title>利用者仮登録：架空市図書館</title>
<style>.x{color:red}</style><script>var secret = "do not read";</script></head>
<body>
<p>本サイトはJavaScriptを前提としています。</p>
<form name="TempUseForm" method="post" action="/opac/preregister.do">
  <dl>
    <dt>当てはまる登録条件をチェックしてください。</dt>
    <dd>
      <input type="radio" name="touroku" value="1"><span>在住:架空市に住んでいる方</span>
      <input type="radio" name="touroku" value="2"><span>在勤:架空市に通勤している方</span>
      <input type="radio" name="touroku" value="3">広域利用:上記以外の方
    </dd>
    <input type="hidden" name="hid_session" value="abc">
    <dt>【必須】名前</dt>
    <dd><input type="text" name="251U" maxlength="512"><br>※姓と名の間は１文字あける</dd>
    <dt>【必須】生年月日（半角）</dt>
    <dd><input type="text" name="year_270U" maxlength="4">年
      <select name="month_270U"><option value="01">1</option><option value="02">2</option></select>
      <select name="day_270U"><option value="01">1</option></select><br>※西暦で入力</dd>
    <dt>【必須】電話番号（半角）</dt>
    <dd><input type="text" name="110U1" maxlength="4">-<input type="text" name="110U2" maxlength="4">-<input type="text" name="110U3" maxlength="4">
      <input type="text" name="110U" style="display: none"></dd>
    <div class="onoff" style="display: none;">
      <dt>【在勤の方は必須】在勤先名称</dt>
      <dd><input type="text" name="700U" maxlength="512"></dd>
    </div>
    <dt>予約連絡方法</dt>
    <dd><select name="CTPU"><option value="000">連絡不要</option><option value="004">メール</option></select></dd>
    <dt>【必須】パスワード</dt>
    <dd><input type="password" name="011U"><br>※８～15文字、英字・数字・記号を各１文字以上</dd>
    <dt>【必須】本人確認書類</dt>
    <dd><p>本人確認書類</p>
      <input type="radio" name="opt_cert" value="1">電子送付する
      <input type="radio" name="opt_cert" value="2">持参する</dd>
    <dt>メール</dt>
    <dd><input type="email" name="mail" required></dd>
  </dl>
  <input type="submit" name="submit_btn_register" value="登録">
</form>
<a href="/kurashi/guide.html">登録の案内</a>
<a href="javascript:void(0)">戻る</a>
</body></html>`;

const page = extractPage(FORM, "https://library.example.jp/opac/preregister.do");
const fields = page.forms[0]!.fields;
const byName = (name: string) => fields.find((f) => f.name === name)!;

describe("extractPage", () => {
  it("reads the title, the form and absolute links", () => {
    expect(page.title).toBe("利用者仮登録：架空市図書館");
    expect(page.forms[0]).toMatchObject({ name: "TempUseForm", action: "/opac/preregister.do", method: "post" });
    expect(page.links).toEqual([{ text: "登録の案内", href: "https://library.example.jp/kurashi/guide.html" }]);
  });

  it("keeps only visible text, without scripts or styles", () => {
    expect(page.text).toContain("【必須】名前");
    expect(page.text).toContain("※姓と名の間は１文字あける");
    expect(page.text).not.toContain("do not read");
    expect(page.text).not.toContain("color:red");
  });

  it("groups radio buttons with their option labels", () => {
    expect(byName("touroku")).toMatchObject({
      control: "radio",
      label: "当てはまる登録条件をチェックしてください。",
      required: "no",
      options: [
        { value: "1", label: "在住:架空市に住んでいる方" },
        { value: "2", label: "在勤:架空市に通勤している方" },
        { value: "3", label: "広域利用:上記以外の方" },
      ],
    });
  });

  it("reads required marks, max length and notes", () => {
    expect(byName("251U")).toMatchObject({
      control: "text",
      label: "名前",
      rawLabel: "【必須】名前",
      required: "yes",
      maxLength: 512,
      notes: ["※姓と名の間は１文字あける"],
    });
  });

  it("merges a field split over several inputs", () => {
    expect(byName("year_270U")).toMatchObject({ label: "生年月日（半角）", parts: ["month_270U", "day_270U"], notes: ["※西暦で入力"] });
    expect(byName("110U1")).toMatchObject({ label: "電話番号（半角）", parts: ["110U2", "110U3"] });
  });

  it("ignores hidden and button inputs", () => {
    const names = fields.map((f) => f.name);
    expect(names).not.toContain("hid_session");
    expect(names).not.toContain("110U");
    expect(names).not.toContain("submit_btn_register");
  });

  it("keeps conditional requirements as written, including sections shown only after a choice", () => {
    expect(byName("700U")).toMatchObject({
      label: "在勤先名称",
      required: "conditional",
      requiredNote: "在勤の方は必須",
      initiallyHidden: true,
    });
    expect(byName("251U").initiallyHidden).toBe(false);
    expect(page.text).toContain("【在勤の方は必須】在勤先名称");
  });

  it("finds a required mark written on a separate line from the label", () => {
    expect(byName("opt_cert")).toMatchObject({
      label: "本人確認書類",
      rawLabel: "【必須】本人確認書類",
      required: "yes",
      options: [
        { value: "1", label: "電子送付する" },
        { value: "2", label: "持参する" },
      ],
    });
  });

  it("reads select options", () => {
    expect(byName("CTPU").options).toEqual([
      { value: "000", label: "連絡不要" },
      { value: "004", label: "メール" },
    ]);
  });

  it("marks passwords as sensitive so they are never asked", () => {
    expect(byName("011U")).toMatchObject({ control: "password", sensitive: true, required: "yes" });
    expect(byName("251U").sensitive).toBe(false);
  });

  it("treats the required attribute as required", () => {
    expect(byName("mail")).toMatchObject({ control: "email", required: "yes" });
  });

  it("lists fields in page order", () => {
    expect(fields.map((f) => f.name)).toEqual(["touroku", "251U", "year_270U", "110U1", "700U", "CTPU", "011U", "opt_cert", "mail"]);
  });
});

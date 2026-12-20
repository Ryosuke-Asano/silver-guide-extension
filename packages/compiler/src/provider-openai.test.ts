import { describe, expect, it } from "vitest";
import { createOpenAiCompatProvider } from "./provider-openai.ts";

function fakeFetch(handler: (url: string, init: RequestInit) => Response | Promise<Response>) {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input.toString();
    calls.push({ url, init: init ?? {} });
    return handler(url, init ?? {});
  }) as typeof fetch;
  return { calls, fetchImpl };
}

const ok = (content: string) =>
  new Response(JSON.stringify({ choices: [{ message: { content } }] }), {
    status: 200,
    headers: { "content-type": "application/json" },
  });

describe("createOpenAiCompatProvider", () => {
  it("posts to /chat/completions with the bearer token and returns the content", async () => {
    const { calls, fetchImpl } = fakeFetch(() => ok("{}"));
    const provider = createOpenAiCompatProvider({
      baseUrl: "https://litellm.floorp.app/",
      apiKey: "sk-test",
      model: "team-model",
      fetchImpl,
    });
    const text = await provider.complete({ system: "指示", user: "材料" });
    expect(text).toBe("{}");
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe("https://litellm.floorp.app/chat/completions");
    expect(calls[0]!.init.headers).toMatchObject({ authorization: "Bearer sk-test" });
    const body = JSON.parse(String(calls[0]!.init.body)) as Record<string, unknown>;
    expect(body).toMatchObject({
      model: "team-model",
      temperature: 0,
      messages: [
        { role: "system", content: "指示" },
        { role: "user", content: "材料" },
      ],
    });
  });

  it("throws when the endpoint answers with an error status", async () => {
    const { fetchImpl } = fakeFetch(() => new Response("busy", { status: 503 }));
    const provider = createOpenAiCompatProvider({ baseUrl: "https://litellm.floorp.app", apiKey: "k", model: "m", fetchImpl });
    await expect(provider.complete({ system: "s", user: "u" })).rejects.toThrow("llm_http_503");
  });

  it("throws when the response has no content", async () => {
    const { fetchImpl } = fakeFetch(() => ok(""));
    const provider = createOpenAiCompatProvider({ baseUrl: "https://litellm.floorp.app", apiKey: "k", model: "m", fetchImpl });
    await expect(provider.complete({ system: "s", user: "u" })).rejects.toThrow("llm_empty_response");
  });
});

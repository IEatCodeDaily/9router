import { describe, it, expect } from "vitest";
import { withEmptyStreamRetry } from "../../open-sse/utils/emptyStreamRetry.js";

// Upstream SSE shapes the free lanes actually produce.
const roleChunk = `data: {"choices":[{"delta":{"role":"assistant"}}]}\n\n`;
const finishChunk = `data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n`;
const contentChunk = `data: {"choices":[{"delta":{"content":"pong"}}]}\n\ndata: [DONE]\n\n`;

function sseResponse(parts, { delayMs = 0 } = {}) {
  const encoder = new TextEncoder();
  return new Response(
    new ReadableStream({
      async start(controller) {
        for (const part of parts) {
          if (delayMs) await new Promise((r) => setTimeout(r, delayMs));
          controller.enqueue(encoder.encode(part));
        }
        controller.close();
      },
    }),
    { status: 200, headers: { "content-type": "text/event-stream" } }
  );
}

async function bodyOf(response) {
  return new Response(response.body).text();
}

describe("withEmptyStreamRetry", () => {
  it("retries once when the first stream closes with no content", async () => {
    let calls = 0;
    const refetch = async () => {
      calls++;
      return { response: sseResponse([roleChunk, contentChunk]) };
    };
    const out = await withEmptyStreamRetry({ response: sseResponse([roleChunk, finishChunk]) }, refetch);
    expect(calls).toBe(1);
    expect(await bodyOf(out.response)).toContain("pong");
  });

  it("does not refetch when content arrives on the first attempt", async () => {
    let calls = 0;
    const out = await withEmptyStreamRetry(
      { response: sseResponse([roleChunk, contentChunk]) },
      async () => {
        calls++;
        return { response: sseResponse([contentChunk]) };
      }
    );
    expect(calls).toBe(0);
    expect(await bodyOf(out.response)).toContain("pong");
  });

  it("keeps the empty first stream when the retry is empty too", async () => {
    const out = await withEmptyStreamRetry(
      { response: sseResponse([roleChunk, finishChunk]) },
      async () => ({ response: sseResponse([roleChunk, finishChunk]) })
    );
    const body = await bodyOf(out.response);
    expect(body).toContain("finish_reason");
    expect(body).not.toContain("pong");
  });

  it("treats a tool call as output and does not refetch", async () => {
    let calls = 0;
    const tool = `data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_1","function":{"name":"read_file"}}]}}]}\n\n`;
    const out = await withEmptyStreamRetry({ response: sseResponse([roleChunk, tool]) }, async () => {
      calls++;
      return { response: sseResponse([contentChunk]) };
    });
    expect(calls).toBe(0);
    expect(await bodyOf(out.response)).toContain("tool_calls");
  });
});

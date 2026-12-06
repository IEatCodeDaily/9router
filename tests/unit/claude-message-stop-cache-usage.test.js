import { describe, it, expect } from "vitest";
import { claudeToOpenAIResponse } from "../../open-sse/translator/response/claude-to-openai.js";

// Regression: streams that end through the message_stop fallback (no
// stop_reason delta reached the message_delta branch) must still carry cache
// accounting. Found live on the cc/claude route: the fallback emitted bare
// {prompt_tokens: input_tokens, completion_tokens, total_tokens} — cache read
// and creation dropped, prompt under-counted — so clients recorded
// cache_read_tokens=0 while Anthropic was caching fine.
function run(events) {
  const state = {};
  let final = null;
  for (const ev of events) {
    for (const chunk of claudeToOpenAIResponse(ev, state) || []) {
      if (chunk.choices?.[0]?.finish_reason) final = chunk;
    }
  }
  return final;
}

const base = (usage, extra = []) => [
  { type: "message_start", message: { id: "m", model: "claude-opus-5-5", usage } },
  { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
  { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "OK" } },
  { type: "content_block_stop", index: 0 },
  ...extra,
  { type: "message_stop" },
];

describe("claudeToOpenAIResponse message_stop fallback cache usage", () => {
  it("message_stop fallback folds cache into prompt and emits prompt_tokens_details", () => {
    const final = run(base(
      { input_tokens: 6519, cache_read_input_tokens: 0, cache_creation_input_tokens: 4503, output_tokens: 1 },
      [{ type: "message_delta", delta: {}, usage: { output_tokens: 16 } }],
    ));
    expect(final.choices[0].finish_reason).toBe("stop");
    expect(final.usage.prompt_tokens).toBe(6519 + 4503);
    expect(final.usage.completion_tokens).toBe(16);
    expect(final.usage.total_tokens).toBe(6519 + 4503 + 16);
    expect(final.usage.prompt_tokens_details.cache_creation_tokens).toBe(4503);
    expect(final.usage.prompt_tokens_details.cached_tokens).toBeUndefined();
  });

  it("message_stop fallback carries cache reads from message_start", () => {
    const final = run(base(
      { input_tokens: 500, cache_read_input_tokens: 308140, cache_creation_input_tokens: 260, output_tokens: 1 },
      [{ type: "message_delta", delta: {}, usage: { output_tokens: 16 } }],
    ));
    expect(final.usage.prompt_tokens).toBe(500 + 308140 + 260);
    expect(final.usage.prompt_tokens_details.cached_tokens).toBe(308140);
    expect(final.usage.prompt_tokens_details.cache_creation_tokens).toBe(260);
  });

  it("healthy stop_reason path is unchanged", () => {
    const final = run(base(
      { input_tokens: 500, cache_read_input_tokens: 308140, cache_creation_input_tokens: 260, output_tokens: 1 },
      [{ type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 16 } }],
    ));
    expect(final.usage.prompt_tokens).toBe(500 + 308140 + 260);
    expect(final.usage.prompt_tokens_details.cached_tokens).toBe(308140);
    expect(final.usage.prompt_tokens_details.cache_creation_tokens).toBe(260);
  });

  it("no cache events -> no fabricated prompt_tokens_details", () => {
    const final = run(base({ input_tokens: 100, output_tokens: 1 },
      [{ type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 3 } }]));
    const details = final.usage.prompt_tokens_details || {};
    expect(details.cached_tokens ?? 0).toBe(0);
    expect(details.cache_creation_tokens ?? 0).toBe(0);
  });
});

// The streaming writer re-accumulates usage via extractUsage/mergeUsage and
// re-emits it (buffered + format-filtered) on the finish chunk, replacing the
// translator's usage. extractUsage's claude branches must therefore carry the
// nested prompt_tokens_details forwarding shape themselves.
import { extractUsage, mergeUsage, addBufferToUsage, filterUsageForFormat } from "../../open-sse/utils/usageTracking.js";

describe("extractUsage claude branches carry forwarding details", () => {
  it("message_start extraction keeps nested details through merge/buffer/filter", () => {
    let usage = extractUsage({ type: "message_start", message: { usage: { input_tokens: 4519, cache_read_input_tokens: 0, cache_creation_input_tokens: 4503, output_tokens: 1 } } });
    usage = mergeUsage(usage, extractUsage({ type: "message_delta", usage: { output_tokens: 16 } }));
    const forwarded = filterUsageForFormat(addBufferToUsage(usage), "openai");
    expect(forwarded.prompt_tokens_details.cache_creation_tokens).toBe(4503);
    expect(forwarded.prompt_tokens).toBe(4519 + 2000); // + display buffer
    expect(forwarded.completion_tokens).toBe(16);
  });

  it("no cache events -> no fabricated details", () => {
    const usage = extractUsage({ type: "message_start", message: { usage: { input_tokens: 100, output_tokens: 1 } } });
    const forwarded = filterUsageForFormat(addBufferToUsage(usage), "openai");
    const details = forwarded.prompt_tokens_details || {};
    expect(details.cached_tokens ?? 0).toBe(0);
    expect(details.cache_creation_tokens ?? 0).toBe(0);
  });
});

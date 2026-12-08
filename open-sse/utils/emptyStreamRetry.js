// OpenCode free lanes answer with an empty SSE stream now and then: HTTP 200,
// role chunk, finish chunk, no content, no tool calls, no usage. The client then
// holds an empty assistant turn (agent harnesses hang on it). Retrying once costs
// one upstream call and turns that into a normal answer.
//
// Keep the peek cheap: the stream is only held until the first chunk that carries
// real output, then it is replayed as-is. A stalled first token is bounded by
// peekMs; a stream that is slower than that is handed through untouched.

// "content":"x", "reasoning_content":"x", "text":"x", "tool_calls":[...] — but not
// "role":"assistant" or "finish_reason":"stop", which are what an empty stream has.
const VALUABLE = /"(?:content|reasoning_content|reasoning|text)":"[^"]|"tool_calls":\s*\[|"functionCall":/;
const MAX_PEEK_BYTES = 262144;

async function peekStream(response, peekMs) {
  const reader = response.body.getReader();
  const chunks = [];
  const decoder = new TextDecoder();
  const deadline = Date.now() + peekMs;
  let text = "";
  let valuable = false;
  let ended = false;
  let cancelled = false;

  while (!valuable && !ended) {
    const left = deadline - Date.now();
    if (left <= 0) break;
    const result = await Promise.race([
      reader.read(),
      new Promise((resolve) => setTimeout(() => resolve({ timeout: true }), left)),
    ]);
    if (result.timeout) break;
    if (result.done) {
      ended = true;
      break;
    }
    chunks.push(result.value);
    text += decoder.decode(result.value, { stream: true });
    if (VALUABLE.test(text) || text.length > MAX_PEEK_BYTES) valuable = true;
  }

  const replay = () => new Response(
    new ReadableStream({
      start(controller) {
        for (const chunk of chunks) controller.enqueue(chunk);
        if (ended) {
          controller.close();
          return;
        }
        (async () => {
          try {
            for (;;) {
              const next = await reader.read();
              if (next.done) {
                controller.close();
                return;
              }
              controller.enqueue(next.value);
            }
          } catch (error) {
            try { controller.error(error); } catch { /* already closed */ }
          }
        })();
      },
      cancel(reason) {
        cancelled = true;
        try { reader.cancel(reason); } catch { /* already closed */ }
      },
    }),
    { status: response.status, statusText: response.statusText, headers: response.headers }
  );

  return { valuable, ended, cancelled, replay };
}

/**
 * Retry `refetch` once when the first stream closed without producing any output.
 * Returns the second attempt when it has output, otherwise the first (so the
 * caller's empty-stream error path still applies).
 */
export async function withEmptyStreamRetry(result, refetch, { peekMs = 20000 } = {}) {
  if (!result?.response?.body) return result;

  const first = await peekStream(result.response, peekMs);
  if (first.valuable || first.cancelled) return { ...result, response: first.replay() };
  if (!first.ended) return { ...result, response: first.replay() }; // slow, not empty

  let retried;
  try {
    retried = await refetch();
  } catch {
    return { ...result, response: first.replay() };
  }
  if (!retried?.response?.body) return { ...result, response: first.replay() };

  const second = await peekStream(retried.response, peekMs);
  if (second.ended && !second.valuable) {
    return { ...result, response: first.replay() };
  }
  return { ...retried, response: second.replay() };
}

export const __testing = { VALUABLE, peekStream };

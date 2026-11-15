/**
 * Minimal text/event-stream reader: yields the `data:` payload of each event.
 * Handles events split across network chunks and CRLF line endings.
 */
export async function* readSSEData(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let dataLines: string[] = [];
  let finished = false;

  function* takeLines(flush: boolean): Generator<string> {
    let newline: number;
    while ((newline = buffer.indexOf("\n")) !== -1) {
      let line = buffer.slice(0, newline);
      buffer = buffer.slice(newline + 1);
      if (line.endsWith("\r")) line = line.slice(0, -1);
      yield* handleLine(line);
    }
    if (flush && buffer.length > 0) {
      const line = buffer.endsWith("\r") ? buffer.slice(0, -1) : buffer;
      buffer = "";
      yield* handleLine(line);
    }
  }

  function* handleLine(line: string): Generator<string> {
    if (line === "") {
      if (dataLines.length > 0) {
        yield dataLines.join("\n");
        dataLines = [];
      }
      return;
    }
    if (line.startsWith(":")) return; // comment / keep-alive
    if (line.startsWith("data:")) {
      const value = line.slice(5);
      dataLines.push(value.startsWith(" ") ? value.slice(1) : value);
    }
    // `event:`, `id:` and `retry:` fields are not used by OpenAI-style streams.
  }

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      yield* takeLines(false);
    }
    buffer += decoder.decode();
    yield* takeLines(true);
    if (dataLines.length > 0) yield dataLines.join("\n");
    finished = true;
  } finally {
    // If the consumer stopped early, close the upstream connection.
    if (!finished) await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

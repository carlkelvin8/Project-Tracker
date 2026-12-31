/* The connection to the AI service, against a server on this computer that answers as it does. */
const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const { connectAI } = require("../ai.js");

const MODEL = {
  type: "model", id: "model-a", display_name: "Model A", created_at: "2026-01-01T00:00:00Z", max_input_tokens: 200000, max_tokens: 64000,
  capabilities: { thinking: { supported: true, types: { adaptive: { supported: true }, enabled: { supported: false } } }, effort: { supported: true } },
};

/* What the service sends for a streamed answer */
function stream(res, { text = "Hello", stop = "end_turn", model = "model-a" } = {}) {
  res.writeHead(200, { "Content-Type": "text/event-stream" });
  const send = (event) => res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
  send({ type: "message_start", message: { id: "msg_1", type: "message", role: "assistant", content: [], model, stop_reason: null, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 1 } } });
  if (text) {
    send({ type: "content_block_start", index: 0, content_block: { type: "text", text: "" } });
    send({ type: "content_block_delta", index: 0, delta: { type: "text_delta", text } });
    send({ type: "content_block_stop", index: 0 });
  }
  send({ type: "message_delta", delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: 5 } });
  send({ type: "message_stop" });
  res.end();
}
const fail = (res, status, message) => {
  res.writeHead(status, { "Content-Type": "application/json", "x-should-retry": "false" });
  res.end(JSON.stringify({ type: "error", error: { type: "invalid_request_error", message } }));
};

async function service(t, answer) {
  const seen = [];
  const server = http.createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    const url = new URL(req.url, "http://x");
    seen.push({ method: req.method, path: url.pathname, headers: req.headers, body: body && JSON.parse(body) });
    if (req.method === "GET" && url.pathname === "/v1/models") {
      res.writeHead(200, { "Content-Type": "application/json" });
      return res.end(JSON.stringify({ data: [MODEL], has_more: false, first_id: MODEL.id, last_id: MODEL.id }));
    }
    if (req.method === "GET") {
      if (url.pathname !== "/v1/models/model-a") return fail(res, 404, "no such model");
      res.writeHead(200, { "Content-Type": "application/json" });
      return res.end(JSON.stringify(MODEL));
    }
    return answer(res, JSON.parse(body), req);
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  t.after(() => new Promise((done) => {
    server.close(done);
    server.closeAllConnections();
  }));
  return { seen, ai: connectAI({ ANTHROPIC_API_KEY: "test-key", ANTHROPIC_BASE_URL: `http://127.0.0.1:${server.address().port}` }) };
}
const QUESTION = { model: "model-a", system: "Be short.", prompt: "Say hello." };

test("without a key there is no AI", () => {
  assert.equal(connectAI({}), null);
});

test("it asks with the server's key, streams the answer, and lets the service fall back when a model declines", async (t) => {
  const { seen, ai } = await service(t, (res) => stream(res, { text: "Hello there." }));
  assert.deepEqual(await ai.models(), [{ id: "model-a", name: "Model A" }]);
  assert.deepEqual(await ai.write(QUESTION), { text: "Hello there.", model: "model-a" });
  const asked = seen.at(-1);
  assert.equal(asked.path, "/v1/messages");
  assert.equal(asked.headers.authorization, "Bearer test-key");
  assert.equal(asked.headers["anthropic-version"], "2026-10-21");
  assert.match(asked.headers["anthropic-beta"], /server-side-fallback/);
  assert.deepEqual(
    [asked.body.model, asked.body.stream, asked.body.fallbacks, asked.body.thinking, asked.body.output_config, asked.body.max_tokens, asked.body.messages],
    ["model-a", true, "default", { type: "adaptive" }, { effort: "high" }, 32000, [{ role: "user", content: "Say hello." }]],
  );
  assert.equal(asked.body.tools, undefined, "it can only write");
});

test("a model without fallbacks is asked again without them", async (t) => {
  const { seen, ai } = await service(t, (res, body) => (body.fallbacks ? fail(res, 400, "fallbacks: not supported for this model") : stream(res, { text: "Fine." })));
  assert.equal((await ai.write(QUESTION)).text, "Fine.");
  const posts = seen.filter((r) => r.method === "POST");
  assert.equal(posts.length, 2);
  assert.equal(posts[1].body.fallbacks, undefined);
});

test("what goes wrong is said in words that hold nothing of what was asked", async (t) => {
  let mode = "refusal";
  const { ai } = await service(t, (res) => {
    if (mode === "refusal") return stream(res, { text: "", stop: "refusal" });
    if (mode === "long") return stream(res, { text: "Part of it", stop: "max_tokens" });
    return fail(res, 401, "invalid x-api-key test-key");
  });
  const why = async (question = QUESTION) => ai.write(question).then(() => assert.fail("it should not work"), (error) => ai.reasonOf(error));
  assert.equal(await why(), "The AI declined to write this.");
  mode = "long";
  assert.match((await ai.write(QUESTION)).text, /^Part of it\n\n\(Cut off/);
  mode = "key";
  assert.equal(await why(), "The AI service does not accept the server's key.");
  assert.equal(await why({ ...QUESTION, model: "model-b" }), "The AI service does not have this model. An admin can pick another.");
});

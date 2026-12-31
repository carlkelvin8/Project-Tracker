/* The AI that helps write, when the server has a key for it. The key stays on the server: the page never gets it, and it is
   not in the database or in backups. Which model it uses, an admin picks from those the service offers. */
"use strict";

class Declined extends Error {}

/* ANTHROPIC_API_KEY turns it on. Without it the assistant words its answers from the records only. */
function connectAI({ ANTHROPIC_API_KEY: apiKey, ANTHROPIC_BASE_URL: baseURL }) {
  if (!apiKey) return null;
  const Anthropic = require("@anthropic-ai/sdk");
  const client = new Anthropic({ apiKey, authToken: null, ...(baseURL && { baseURL }), maxRetries: 1, timeout: 60e3 });
  const known = new Map(); /* What each model can do, asked once */
  const about = async (model) => {
    if (!known.has(model)) known.set(model, await client.models.retrieve(model));
    return known.get(model);
  };

  return {
    async models() {
      const list = [];
      for await (const model of client.models.list({ limit: 100 })) list.push({ id: model.id, name: model.display_name });
      return list;
    },
    /* One answer to one question. It has no tools, so it can only write. */
    async write({ model, system, prompt }) {
      const info = await about(model);
      const can = info.capabilities ?? {};
      const request = {
        model, system, messages: [{ role: "user", content: prompt }], max_tokens: Math.min(info.max_tokens || 8000, 32000),
        ...(can.thinking?.types?.adaptive?.supported && { thinking: { type: "adaptive" } }),
        ...(can.effort?.supported && { output_config: { effort: "high" } }),
      };
      const signal = AbortSignal.timeout(240e3); /* Vercel stops a request after 300 seconds */
      let message;
      try {
        /* If a model's safety check turns the request down, the service tries the model that it recommends instead. */
        message = await client.beta.messages.stream({ ...request, betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" }, { signal }).finalMessage();
      } catch (error) {
        if (!(error instanceof Anthropic.BadRequestError)) throw error;
        message = await client.messages.stream(request, { signal }).finalMessage(); /* A model without that */
      }
      if (message.stop_reason === "refusal") throw new Declined("The AI declined to write this.");
      const text = message.content.filter((block) => block.type === "text").map((block) => block.text).join("").trim();
      if (!text) throw new Declined("The AI wrote nothing.");
      return { text: message.stop_reason === "max_tokens" ? `${text}\n\n(Cut off: it was too long.)` : text, model: message.model };
    },
    /* In words for a person. The error's own text is not shown, as it can repeat what was asked. */
    reasonOf(error) {
      if (error instanceof Declined) return error.message;
      if (error instanceof Anthropic.AuthenticationError) return "The AI service does not accept the server's key.";
      if (error instanceof Anthropic.PermissionDeniedError) return "The server's key may not use this model.";
      if (error instanceof Anthropic.NotFoundError) return "The AI service does not have this model. An admin can pick another.";
      if (error instanceof Anthropic.RateLimitError) return "The AI service is busy. Try again in a minute.";
      if (error instanceof Anthropic.APIUserAbortError || error instanceof Anthropic.APIConnectionTimeoutError || error?.name === "TimeoutError") return "The AI took too long.";
      if (error instanceof Anthropic.APIConnectionError) return "The AI service could not be reached.";
      if (error instanceof Anthropic.APIError && error.status) return `The AI service answered with an error (${error.status}).`;
      return "The AI did not work.";
    },
  };
}

module.exports = { connectAI };

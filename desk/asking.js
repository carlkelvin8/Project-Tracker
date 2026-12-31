/* Asking the assistant: what it may read is gathered while the database is held, the AI is called while it is not, and its
   answer is kept after. Nothing else waits for the AI. */
"use strict";
const { Refused } = require("../refused.js");

/* `ai` is what ai.js gives, or nothing when the server has no key for it. */
module.exports = ({ db, ai }) => {
  const as = (kind, allowed, work) => db[kind](async (t) => {
    const user = await allowed(t);
    await t.become(user);
    return work(t, user);
  });

  async function ask(allowed, input) {
    const { prompt, ...made } = await as("write", allowed, (t, user) => t.assistantAsk(user, input, Boolean(ai)));
    if (!prompt) return made;
    let result;
    try {
      result = await ai.write(prompt);
    } catch (error) {
      result = { problem: ai.reasonOf(error) };
      console.error("The assistant's AI:", error.status ?? "", error.message);
    }
    const work = await as("write", allowed, async (t, user) => {
      await t.assistantSettle(user, made.id, result);
      return t.work();
    });
    return { id: made.id, work, ...(result.problem && { problem: result.problem }) };
  }

  /* Those the AI service offers, for someone who may choose */
  async function models(allowed) {
    const current = await as("read", allowed, (t, user) => t.assistantModels(user));
    if (!ai) return { key: false, models: [], model: current };
    try {
      return { key: true, models: await ai.models(), model: current };
    } catch (error) {
      return { key: true, models: [], model: current, problem: ai.reasonOf(error) };
    }
  }
  async function choose(allowed, { model }) {
    await as("read", allowed, (t, user) => t.assistantModels(user)); /* Before the AI service is asked anything */
    const wanted = typeof model === "string" ? model.trim() : "";
    if (wanted) {
      if (!ai) throw new Refused(409, "The server has no key for the AI service yet.");
      const offered = await ai.models().catch((error) => {
        throw new Refused(502, ai.reasonOf(error));
      });
      if (!offered.some((m) => m.id === wanted)) throw new Refused(400, "The AI service does not offer that model.", { field: "model" });
    }
    const work = await as("write", allowed, async (t, user) => {
      await t.assistantSetModel(user, wanted);
      return t.work();
    });
    return { work, model: wanted };
  }

  return { ready: Boolean(ai), ask, models, choose };
};

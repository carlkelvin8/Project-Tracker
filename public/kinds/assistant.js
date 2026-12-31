/* The assistant: what it can be asked. A person is offered a task when they may see one of the areas it reads. It only
   writes words for a person to read; it sends and changes nothing by itself. */
(function (root) {
  "use strict";
  const K = typeof require === "function" ? require("../kinds.js") : root.Kinds;
  const { number } = K.fields;

  /* `needs`: any one of these areas is enough. `asks`: what has to be chosen first. */
  const ASSISTS = [
    { key: "company", name: "How the company is doing", about: "This month next to the last one, and what to do about it.", needs: ["dashboard"] },
    { key: "week", name: "Weekly summary", about: "The week so far, or the last one until Thursday: the numbers, the reports, what comes next.", needs: ["dashboard"] },
    { key: "reports", name: "What the reports say", about: "The approved reports of the last two weeks, in short.", needs: ["reports"] },
    { key: "bottlenecks", name: "What slows us down", about: "What is late, stuck or waiting for someone.", needs: ["delivery", "sales", "support", "quality", "readiness"] },
    { key: "risks", name: "Project risks", about: "Which projects are in trouble, why, and what to do.", needs: ["delivery"] },
    { key: "followups", name: "Who to follow up", about: "Deals that wait for a call or a message, the most important first.", needs: ["sales"] },
    { key: "marketing", name: "Marketing ideas", about: "What brought people in, what did not, and what to try next.", needs: ["marketing"] },
    { key: "email", name: "Draft an email", about: "A personal email to one contact. You read it, change it, and send it the usual way.", needs: ["sales"], asks: "contact" },
    { key: "minutes", name: "Sum up a meeting", about: "What was decided and who does what, from its minutes.", needs: ["company"], asks: "meeting" },
  ];
  /* What an email is for */
  const PURPOSES = [["intro", "Introduce ourselves"], ["follow", "Follow up"], ["meeting", "Ask for a meeting"], ["proposal", "After the proposal"], ["thanks", "Say thank you"]];
  const canAssist = (me, task) => K.level(me, "assistant") >= 1 && task.needs.some((area) => K.level(me, area) >= 1);

  K.add({}, {
    assistantDaily: number("AI answers a day, for everyone together", { area: "assistant", start: 40, min: 0, max: 500, about: "Each one is paid for on the account of the AI service. 0 turns AI writing off." }),
  });
  Object.assign(K, { ASSISTS, PURPOSES, canAssist });
})(this);

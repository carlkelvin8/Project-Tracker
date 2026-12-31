/* Marketing: plans, campaigns, and what is posted where. */
(function (root) {
  "use strict";
  const K = typeof require === "function" ? require("../kinds.js") : root.Kinds;
  const { text, long, person, date, moment, choice, many, link, number, money, lines, ref } = K.fields;
  const CHANNELS = [["facebook", "Facebook"], ["linkedin", "LinkedIn"], ["instagram", "Instagram"], ["email", "Cold email"], ["website", "Website"]];
  const aim = (label) => number(label, { min: 1, max: 100000 });
  const approval = (to, back) => ({
    ask: { label: "Ask for approval", from: back, to: "waiting", main: true, note: "What the approver should know" },
    approve: { label: "Approve", from: ["waiting"], to, level: 3, step: "Approved", another: true, main: true },
    back: { label: "Send back", from: ["waiting"], to: back.at(-1), level: 3, step: "Sent back", words: "What should change" },
    change: { label: "Change it", from: [to], to: back.at(-1), reopens: true, confirm: "It needs approval again after this." },
  });

  K.add({
    campaigns: {
      area: "marketing", one: "campaign", many: "campaigns", title: "name", who: ["ownerId"], dates: "endOn", final: ["done", "stopped"], waits: ["waiting"], sealed: ["waiting", "approved", "done", "stopped"],
      sealedWords: "A campaign that waits for approval or has it does not change by itself. Choose Change it first.",
      fields: {
        name: text("Name", { required: true, max: 120 }),
        kind: choice("Kind", [["leads", "New leads"], ["teaser", "Product teaser"], ["launch", "Product launch"], ["email", "Cold email"], ["event", "Event"], ["brand", "Make us known"]], { start: "leads" }),
        status: choice("State", [["draft", "Draft"], ["waiting", "Waiting for approval", "warn"], ["approved", "Approved", "good"], ["done", "Finished"], ["stopped", "Stopped", "bad"]], { start: "draft", flow: true }),
        ownerId: person("Who leads it", { tell: true }), productId: ref("Product", "products"), marketId: ref("Market", "markets"),
        startOn: date("From", { remind: [1], reminds: "Starts on" }), endOn: date("Until"), budget: money("Budget"), channels: many("Where", CHANNELS),
        message: long("What is in it for them", { placeholder: "The one thing that people should remember, in their words" }), audience: long("Who should see it"),
        aimInquiries: aim("Inquiries"), aimLeads: aim("Qualified leads"), aimMeetings: aim("Meetings and demos"), aimWon: aim("Deals won"),
      },
      facts: ["kind", "ownerId", "productId", "startOn", "endOn", "budget", "channels", "status"],
      tabs: [["What is in it for them", ["message"]], ["Who should see it", ["audience", "marketId"]], ["What it should bring", ["aimInquiries", "aimLeads", "aimMeetings", "aimWon"]]],
      columns: ["name", "kind", "status", "channels", "startOn", "endOn", "ownerId"], partColumns: ["name", "kind", "status", "startOn", "endOn", "ownerId"], filters: ["status", "kind", "productId", "ownerId"], sort: "-startOn", tabbed: true, tasks: true,
      parts: [["content", "campaignId", "postAt"], ["deals", "campaignId", "-id"]], stages: ["draft", "waiting", "approved", "done"],
      empty: "A campaign is a few weeks of posts and emails with one message. What it brings in is counted from the deals.",
      actions: {
        ...approval("approved", ["draft"]),
        finish: { label: "Finish it", from: ["approved"], to: "done", main: true, note: "What you would do the same way again, and what not" },
        stop: { label: "Stop it", from: ["approved"], to: "stopped", tell: true, words: "Why it is stopped" },
      },
    },
    content: {
      area: "marketing", one: "piece of content", many: "content", title: "title", who: ["ownerId"], dates: "postAt", final: ["posted", "dropped"], waits: ["waiting"], sealed: ["waiting", "approved", "posted", "dropped"],
      sealedWords: "What waits for approval or has it does not change by itself. Choose Change it first.",
      fields: {
        title: text("What it is about", { required: true, max: 160, placeholder: "What is it about?" }),
        channel: choice("Where", CHANNELS, { start: "facebook" }),
        format: choice("As", [["post", "Post"], ["picture", "Picture"], ["video", "Video or reel"], ["story", "Story"], ["slides", "Slides"], ["article", "Article"]], { start: "post" }),
        status: choice("State", [["idea", "Idea"], ["writing", "Being made", "go"], ["waiting", "Waiting for approval", "warn"], ["approved", "Approved", "look"], ["posted", "Posted", "good"], ["dropped", "Dropped", "bad"]], { start: "idea", flow: true }),
        postAt: moment("Post it on", { remind: [0], reminds: "Post it on", missing: "Not planned yet" }), ownerId: person("Who makes it", { tell: true }),
        campaignId: ref("Campaign", "campaigns", { parent: true }), productId: ref("Product", "products"),
        words: long("Text", { placeholder: "The words as they will be posted" }), brief: long("What it should do", { placeholder: "Who is it for, and what should they do after seeing it?" }),
        fromId: ref("Made from", "content", { set: true }), postedAt: moment("Posted", { set: true }), link: link("Where it is", { set: true }),
        reach: number("People who saw it", { set: true }), reactions: number("Reactions", { set: true }), comments: number("Comments", { set: true }), shares: number("Shares", { set: true }), clicks: number("Clicks", { set: true }),
        countedOn: date("Counted on", { set: true }),
      },
      facts: ["channel", "format", "postAt", "ownerId", "campaignId", "productId", "status"], factsMore: ["postedAt", "link", "fromId"], tabs: [["Text", ["words"]], ["What it should do", ["brief"]]],
      columns: ["title", "channel", "campaignId", "postAt", "ownerId", "status"], partColumns: ["title", "channel", "postAt", "ownerId", "status"], columnsMore: { engaged: { name: "engaged", label: "Engagement", type: "number" } },
      filters: ["status", "channel", "campaignId", "ownerId"], sort: "postAt", search: ["title", "words"], board: "status", card: ["channel", "postAt", "ownerId"], stages: ["idea", "writing", "waiting", "approved", "posted"], tasks: true,
      parts: [["content", "fromId", "-id", "Made from this"]], filesName: "Pictures and videos", empty: "Ideas for posts. Each is made, approved, posted on its day, and then counted.",
      actions: {
        start: { label: "Start making it", from: ["idea"], to: "writing", main: true },
        ...approval("approved", ["idea", "writing"]),
        post: { label: "It is posted", from: ["approved"], to: "posted", main: true, ask: { postedAt: moment("Posted on", { required: true, start: () => new Date().toISOString() }), link: link("Link to it", { wide: "full", placeholder: "https://" }) } },
        count: { label: "Enter its numbers", from: ["posted"], main: true, done: "Numbers saved", ask: { reach: number("People who saw it"), reactions: number("Reactions"), comments: number("Comments"), shares: number("Shares"), clicks: number("Clicks") }, confirm: "As the channel shows them now. You can enter them again later." },
        drop: { label: "Drop", from: ["idea", "writing", "waiting", "approved"], to: "dropped" },
        reopen: { label: "Take it up again", from: ["dropped"], to: "idea" },
      },
    },
    workplans: {
      area: "marketing", one: "work plan", many: "work plans", title: "title", who: ["ownerId"], dates: "endOn", final: ["done", "dropped"], waits: ["waiting"], sealed: ["waiting", "approved", "done", "dropped"],
      sealedWords: "A plan that waits for approval or has it does not change by itself. Choose Change it first.",
      fields: {
        title: text("Name", { required: true, max: 120, placeholder: "Like January 2027" }), startOn: date("From", { required: true }), endOn: date("Until", { required: true, remind: [0], reminds: "Ends on" }), ownerId: person("Who leads it", { tell: true }),
        status: choice("State", [["draft", "Draft"], ["waiting", "Waiting for approval", "warn"], ["approved", "Approved", "good"], ["done", "Finished"], ["dropped", "Dropped", "bad"]], { start: "draft", flow: true }),
        goal: long("What it should achieve"), steps: lines("What will be done", { placeholder: "One thing on each line" }),
        aimPosts: aim("Posts"), aimInquiries: aim("Inquiries"), aimLeads: aim("Qualified leads"), aimMeetings: aim("Meetings and demos"), aimWon: aim("Deals won"),
      },
      facts: ["startOn", "endOn", "ownerId", "status"], tabs: [["What it should achieve", ["goal"]], ["What will be done", ["steps"]], ["What it should bring", ["aimPosts", "aimInquiries", "aimLeads", "aimMeetings", "aimWon"]]],
      columns: ["title", "startOn", "endOn", "ownerId", "status"], filters: ["status", "ownerId"], sort: "-startOn", stages: ["draft", "waiting", "approved", "done"], tasks: true,
      empty: "What marketing does in a week, a month or a quarter, and what it should bring in.",
      actions: { ...approval("approved", ["draft"]), finish: { label: "Finish it", from: ["approved"], to: "done", main: true, note: "What you learned" }, drop: { label: "Drop", from: ["draft", "waiting", "approved"], to: "dropped" } },
    },
  });
  K.CHANNELS = CHANNELS;
})(this);

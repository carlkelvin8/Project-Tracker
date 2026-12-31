/* The page behind the link at the end of an email. A visit alone changes nothing: mail programs look at links by themselves. */
(function () {
  "use strict";
  const [title, words, button] = ["h1", "#words", "button"].map((what) => document.querySelector(what));

  button.addEventListener("click", async () => {
    button.disabled = true;
    try {
      const res = await fetch(`/api/stop/${encodeURIComponent(location.search.slice(1))}`, { method: "POST" });
      const data = await res.json();
      if (res.ok) {
        title.textContent = "Done";
        words.textContent = `${data.address} gets no more emails from us. If that was a mistake, answer the last one you got.`;
        button.remove();
        return;
      }
      words.textContent = data.error;
    } catch {
      words.textContent = "That did not work. Check that you are connected, then try again.";
    }
    button.disabled = false;
  });
})();

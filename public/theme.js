/* Light or dark. It runs before the page is drawn, so the wrong one never shows first. Auto is what the device uses;
   a choice is kept in this browser. */
(function () {
  "use strict";
  const KEY = "izipcore-theme";
  const device = matchMedia("(prefers-color-scheme: dark)");

  function show() {
    const choice = localStorage.getItem(KEY) ?? "";
    const dark = choice ? choice === "dark" : device.matches;
    document.documentElement.dataset.theme = dark ? "dark" : "light";
    /* The bar around the page, on phones and in the installed app: the --sheet color of each theme */
    document.querySelector('meta[name="theme-color"]').content = dark ? "#18389c" : "#1f4fd6";
    for (const input of document.querySelectorAll("[name=theme]")) input.checked = input.value === choice;
  }

  show();
  document.addEventListener("DOMContentLoaded", show);
  device.addEventListener("change", show);
  window.addEventListener("storage", show); /* Chosen in another tab */
  document.addEventListener("change", ({ target }) => {
    if (target.name !== "theme") return;
    if (target.value) localStorage.setItem(KEY, target.value);
    else localStorage.removeItem(KEY);
    show();
  });
})();

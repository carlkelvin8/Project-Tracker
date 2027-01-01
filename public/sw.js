/* Runs beside the page. It lets the tracker be installed, opens it when the server is out of reach, and shows
   notifications outside the page. Projects and tasks are never kept here: nothing under /api/ goes through it. */
"use strict";
const CACHE = "page-3";
const PAGE = ["./", "theme.js", "store.js", "letters.js", "kinds.js", "kinds/company.js", "kinds/office.js", "kinds/reports.js", "kinds/goals.js", "kinds/readiness.js", "kinds/products.js", "kinds/delivery.js", "kinds/quality.js", "kinds/support.js", "kinds/finance.js", "kinds/pay.js", "kinds/sales.js", "kinds/marketing.js", "kinds/email.js", "kinds/assistant.js", "period.js", "chart.js", "ui.js", "desk.js", "sheet.js", "areas/office.js", "areas/company.js", "areas/readiness.js", "areas/goals.js", "areas/reports.js", "areas/sales.js", "areas/marketing.js", "areas/email.js", "areas/products.js", "areas/delivery.js", "areas/quality.js", "areas/support.js", "areas/finance.js", "areas/pay.js", "areas/dashboard.js", "areas/assistant.js", "areas/privacy.js", "areas/settings.js", "app.js", "tour.js", "styles.css", "desk.css",
  "assets/mark.svg", "assets/fonts/anton.woff2", "assets/fonts/manrope.woff2"];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(PAGE)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (event) => {
  event.waitUntil(caches.keys()
    .then((names) => Promise.all(names.filter((name) => name !== CACHE).map((name) => caches.delete(name))))
    .then(() => self.clients.claim()));
});

/* The server first, so an update shows at once. The copy is only for when it does not answer. */
self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== location.origin || url.pathname.startsWith("/api/")) return;
  event.respondWith(
    fetch(request).then((response) => {
      if (response.ok) {
        const copy = response.clone();
        event.waitUntil(caches.open(CACHE).then((cache) => cache.put(request, copy)));
      }
      return response;
    }).catch(async () => (await caches.match(request, { ignoreSearch: true })) ?? Response.error()),
  );
});

const pages = () => self.clients.matchAll({ type: "window", includeUncontrolled: true });
self.showNotice = ({ id, title, body }) =>
  self.registration.showNotification(title, { body, tag: `notice-${id}`, data: { id }, icon: "assets/icon-192.png" });
self.addEventListener("message", (event) => {
  /* Not when the tracker is already in front of them in another window */
  event.waitUntil(pages().then((all) => !all.some((page) => page.visibilityState === "visible") && self.showNotice(event.data)));
});
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(pages().then(async ([page]) => {
    if (!page) return self.clients.openWindow("./#/inbox");
    await page.focus();
    page.postMessage({ open: event.notification.data.id });
  }));
});

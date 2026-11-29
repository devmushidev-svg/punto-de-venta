self.addEventListener("activate", (event) => {
  event.waitUntil(Promise.all([
    caches.delete("pf-api-catalog"),
    caches.delete("pf-api-catalog-v2"),
  ]));
});

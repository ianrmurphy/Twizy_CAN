// Offline shell service worker (network first for the app files, cache as fallback).
const CACHE_NAME = "twizy-slcan-diag-shell-v1";
const CACHE_PREFIX = "twizy-slcan-diag-shell-";
const PRECACHE_URLS = [
  "./",
  "index.html",
  "config.js",
  "globals.js",
  "sevcon-faults.js",
  "canbus.js",
  "diag-tables.js",
  "slcan.js",
  "sdo.js",
  "isotp.js",
  "tuning.js",
  "cli.js",
  "sim-dictionary.js",
  "sim.js",
  "app.js",
  "manifest.webmanifest",
  "icons/icon-192.svg",
  "icons/icon-512.svg",
];
const SHELL_ASSET_PATHS = new Set(PRECACHE_URLS.map((url) => new URL(url, self.location.href).pathname));

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.addAll(PRECACHE_URLS)));
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const names = await caches.keys();
      await Promise.all(names.filter((n) => n.startsWith(CACHE_PREFIX) && n !== CACHE_NAME).map((n) => caches.delete(n)));
      await self.clients.claim();
    })()
  );
});

async function networkFirst(request, fallbackUrl) {
  const cache = await caches.open(CACHE_NAME);
  try {
    const response = await fetch(request);
    if (response.ok) cache.put(request, response.clone());
    return response;
  } catch {
    return (await cache.match(request)) || (fallbackUrl && (await cache.match(fallbackUrl))) || Response.error();
  }
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (request.mode === "navigate") {
    event.respondWith(networkFirst(request, "./"));
    return;
  }
  if (SHELL_ASSET_PATHS.has(url.pathname)) {
    event.respondWith(networkFirst(request));
  }
});

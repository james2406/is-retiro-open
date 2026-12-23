import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import test, { type TestContext } from "node:test";
import { fetchRetiroStatus } from "./madridApi";
import handler from "../../api/status";

const request = globalThis.fetch;

async function serve(t: TestContext, upstream: typeof fetch) {
  t.mock.method(globalThis, "fetch", upstream);
  const server = createServer(handler).listen(0, "127.0.0.1");
  t.after(() => { server.closeAllConnections(); server.close(); });
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address === "object");
  return `http://127.0.0.1:${address.port}/api/status`;
}

function madrid(code: unknown, guidance?: unknown) {
  return {
    features: [
      { attributes: { ZONA_VERDE: "Casa de Campo", ALERTA_DESCRIPCION: 1 } },
      { attributes: {
        ZONA_VERDE: "Jardines del Buen Retiro",
        ALERTA_DESCRIPCION: code,
        FECHA_INCIDENCIA: "14/08/2026",
        HORARIO_INCIDENCIA: "De 10:00H a 12:00H",
        OBSERVACIONES: "Obras en el estanque",
        PREVISION_APERTURA: guidance,
      } },
    ],
  };
}

test("GET shares a verified reading for one minute only at the Vercel CDN", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-08-14T10:15:00Z") });
  const url = await serve(t, async () => Response.json(madrid(3)));
  const response = await request(url);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("access-control-allow-origin"), "*");
  assert.equal(response.headers.get("vercel-cdn-cache-control"), "public, max-age=60, must-revalidate");
  assert.equal(response.headers.get("cache-control"), "public, max-age=0, must-revalidate");
  const reading = await response.json();
  assert.deepEqual(reading, {
    code: 3, status: "open", message: "Estado actual del parque",
    incidents: "De 10:00H a 12:00H", observations: "Obras en el estanque",
    source_updated_at: "14/08/2026",
    updated_at: "2026-08-14T10:15:00.000Z",
  });
});

test("GET preserves only Madrid's two reopening instructions, never an opening time", async (t) => {
  let guidance: unknown;
  const url = await serve(t, async () => Response.json(madrid(7, guidance)));
  for (const [input, expected] of [
    [1, 1], [2, 2], [null, undefined], [undefined, undefined],
    [0, undefined], [3, undefined], ["1", undefined], [1723629600000, undefined],
  ]) {
    guidance = input;
    const response = await request(url);
    const reading = await response.json();
    assert.equal(response.status, 200);
    assert.equal(reading.status, "closed");
    assert.equal(reading.reopening_guidance, expected);
    assert.equal(reading.predicted_opening, undefined);
    assert.equal(reading.observations, "Obras en el estanque");
  }
});

test("only a fresh valid check advances the timestamp, even if the alert is unchanged", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-08-14T10:15:00Z") });
  let code = 6;
  const url = await serve(t, async () => Response.json(madrid(code, 1)));
  async function verified() {
    const response = await request(url);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "public, max-age=0, must-revalidate");
    assert.equal(response.headers.get("vercel-cdn-cache-control"), "public, max-age=60, must-revalidate");
    return response.json();
  }
  const first = await verified();
  assert.equal(first.updated_at, "2026-08-14T10:15:00.000Z");

  t.mock.timers.tick(60_000);
  code = 0;
  const failed = await request(url);
  assert.equal(failed.status, 502);
  assert.equal(failed.headers.get("cache-control"), "no-store");
  assert.equal(failed.headers.get("vercel-cdn-cache-control"), null);
  assert.equal((await failed.json()).updated_at, undefined);

  t.mock.timers.tick(60_000);
  code = 6;
  const repeated = await verified();
  assert.deepEqual(repeated, { ...first, updated_at: "2026-08-14T10:17:00.000Z" });
});

test("OPTIONS allows cross-origin GET without requesting a reading", async (t) => {
  let upstreamRequests = 0;
  const url = await serve(t, async () => {
    upstreamRequests++;
    return Response.json(madrid(1));
  });
  const result = await request(url, { method: "OPTIONS" });
  assert.equal(result.status, 200);
  assert.equal(result.headers.get("access-control-allow-methods"), "GET, OPTIONS");
  assert.equal(result.headers.get("access-control-allow-origin"), "*");
  assert.equal(upstreamRequests, 0);
});

test("GET preserves codes 1–6 and treats Madrid code 7 as closed", async (t) => {
  const cases = [
    [1, 1, "open"], [2, 2, "open"], [3, 3, "open"], [4, 4, "restricted"],
    [5, 5, "closed"], [6, 6, "closed"], [7, 6, "closed"],
  ];
  let alert: unknown;
  const url = await serve(t, async () => Response.json(madrid(alert)));
  for (const [input, code, status] of cases) {
    alert = input;
    const result = await request(url);
    const reading = await result.json();
    assert.equal(result.status, 200);
    assert.deepEqual([reading.code, reading.status], [code, status]);
  }
});

test("GET never caches or infers open from an unusable Madrid response", async (t) => {
  const failures = [
    ...[undefined, null, 0, "1", false, {}, -1, 3.5, 8].map(code => Response.json(madrid(code))),
    Response.json({ features: [] }),
    Response.json({ features: [{ attributes: { ZONA_VERDE: "El Retiro", ALERTA_DESCRIPCION: 3, OBSERVACIONES: {} } }] }),
    Response.json({ features: [{ attributes: { ZONA_VERDE: "Fuera del Retiro", ALERTA_DESCRIPCION: 1 } }] }),
    Response.json({ features: [null] }),
    Response.json({ error: "Layer unavailable" }),
    new Response("broken JSON"),
    new Response("unavailable", { status: 503 }),
  ];
  const url = await serve(t, async () => {
    const next = failures.shift();
    if (!next) throw new Error("offline");
    return next;
  });
  const count = failures.length + 1; // Last request simulates transport failure.
  for (let i = 0; i < count; i++) {
    const result = await request(url);
    assert.equal(result.status, 502);
    assert.equal(result.headers.get("cache-control"), "no-store");
    assert.equal(result.headers.get("vercel-cdn-cache-control"), null);
    const body = await result.json();
    assert.ok(body.error);
    assert.equal(body.updated_at, undefined);
    assert.equal(body.code, undefined);
  }
});

test("the Madrid deadline includes a body stalled after HTTP 200", { timeout: 2000 }, async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const url = await serve(t, async (_, init) => {
    const body = new ReadableStream({
      start(controller) {
        init?.signal?.addEventListener("abort", () => controller.error(init.signal?.reason));
        setImmediate(() => t.mock.timers.tick(8_000));
      },
    });
    return new Response(body);
  });
  const result = await request(url);
  assert.equal(result.status, 504);
  assert.ok((await result.json()).error);
  assert.equal(result.headers.get("cache-control"), "no-store");
});

test("simulations are isolated to preview and development and never shared", async (t) => {
  const environment = process.env.VERCEL_ENV;
  t.after(() => {
    if (environment === undefined) delete process.env.VERCEL_ENV;
    else process.env.VERCEL_ENV = environment;
  });
  const url = await serve(t, async () => Response.json(madrid(3)));
  for (const env of ["preview", "development"]) {
    process.env.VERCEL_ENV = env;
    const simulated = await request(url + "?mock=true&code=6");
    const inspections = await simulated.json();
    assert.equal(inspections.code, 6);
    assert.equal(inspections.reopening_guidance, 1);
    const observations = await request(url + "?code=5");
    assert.equal(observations.headers.get("cache-control"), "no-store");
    assert.equal(observations.headers.get("vercel-cdn-cache-control"), null);
    const closure = await observations.json();
    assert.equal(closure.code, 5);
    assert.equal(closure.reopening_guidance, 2);
    assert.ok(closure.observations?.trim());
    assert.equal(simulated.headers.get("cache-control"), "no-store");
    assert.equal(simulated.headers.get("vercel-cdn-cache-control"), null);
    const unavailable = await request(url + "?mock=unavailable");
    assert.equal(unavailable.status, 502);
    assert.equal(unavailable.headers.get("cache-control"), "no-store");
    assert.equal((await (await request(url)).json()).code, 3);
  }
  process.env.VERCEL_ENV = "production";
  const live = await request(url + "?mock=true&code=6");
  assert.equal((await live.json()).code, 3);
});

const cachedReading = {
  status: "open", code: 3, message: "Estado actual del parque",
  incidents: null, observations: null, updated_at: "2026-08-14T10:00:00.000Z",
  source_updated_at: "14/08/2026", reopening_guidance: 2,
};

test("browser and server use one status path and preserve the last successful check", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-08-14T10:00:01Z") });
  const requests: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string | URL) => {
    requests.push(String(url));
    return Response.json(cachedReading, { headers: { "x-vercel-cache": "HIT" } });
  });
  assert.deepEqual(await fetchRetiroStatus(), cachedReading);
  t.mock.timers.tick(50_000);
  assert.deepEqual(await fetchRetiroStatus({
    origin: "https://example.org", search: "?lang=en&utm_source=ignored",
  }), cachedReading);
  assert.deepEqual(requests, ["/api/status", "https://example.org/api/status"]);
});

function slowDownload(data: unknown, onDownload: () => void) {
  const body = new ReadableStream({
    pull(controller) {
      onDownload();
      controller.enqueue(new TextEncoder().encode(JSON.stringify(data)));
      controller.close();
    },
  }, { highWaterMark: 0 });
  return new Response(body, { headers: { Age: "59" } });
}

function mockDirectCheck(t: TestContext, feed: () => Response, denialAge?: string) {
  const now = Date.parse("2026-08-14T10:00:00Z");
  t.mock.timers.enable({ apis: ["Date"], now });
  Object.defineProperty(globalThis, "window", { value: {}, configurable: true });
  t.after(() => { Reflect.deleteProperty(globalThis, "window"); });
  const requests: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string) => {
    requests.push(url === "/api/status" ? url : new URL(url).hostname);
    if (url !== "/api/status") return feed();
    const headers = new Headers({ Date: new Date(now).toUTCString(), "X-Madrid-Status": "403" });
    if (denialAge !== undefined) headers.set("Age", denialAge);
    return new Response(null, { status: 502, headers });
  });
  return { clock: { earliest: Date.now, latest: Date.now }, requests };
}

test("a direct check needs a readable Age or an explicit no-store directive", async t => {
  const headers = new Headers();
  const { clock } = mockDirectCheck(t, () => Response.json(madrid(1), { headers }));
  const unavailable = () => assert.rejects(fetchRetiroStatus({ clock }), /Cannot verify Madrid alert freshness/);
  await unavailable();
  headers.set("Date", new Date().toUTCString()); // A proxy can refresh Date independently.
  await unavailable();
  for (const age of ["", "invalid", "-1", "0.5"]) {
    headers.set("Age", age);
    await unavailable();
  }
  headers.set("Age", "0");
  assert.equal((await fetchRetiroStatus({ clock })).code, 1);
  headers.delete("Age");
  headers.delete("Date");
  for (const policy of ["no-cache", "x-no-store", 'private="foo, no-store, bar"', "public, \u00a0no-store"]) {
    headers.set("Cache-Control", policy);
    await unavailable();
  }
  headers.set("Cache-Control", "max-age=0, NO-STORE, no-cache");
  assert.equal((await fetchRetiroStatus({ clock })).code, 1);
});

test("a direct check rejects an expired Madrid alert even if only one of Date or Age is visible", async t => {
  const headers = new Headers({ Age: "120" });
  const { clock } = mockDirectCheck(t, () => Response.json(madrid(1), { headers }));
  await assert.rejects(fetchRetiroStatus({ clock }), /Expired park status response/);
  headers.delete("Age");
  headers.set("Cache-Control", "no-store");
  headers.set("Date", "Fri, 14 Aug 2026 09:58:00 GMT");
  await assert.rejects(fetchRetiroStatus({ clock }), /Expired park status response/);
});

test("a malformed Age on the API denial cannot trigger a direct check", async t => {
  const { clock, requests } = mockDirectCheck(t, () => Response.json(madrid(1)), "120.5");
  await assert.rejects(fetchRetiroStatus({ clock }), /HTTP 502/);
  assert.deepEqual(requests, ["/api/status"]);
});

test("a direct alert with only a whole-second Age cannot certify the final half second", async t => {
  let elapsed = 0;
  t.mock.method(performance, "now", () => elapsed);
  const { clock } = mockDirectCheck(t, () => {
    elapsed += 500;
    t.mock.timers.tick(500);
    return Response.json(madrid(1), { headers: { Age: "59" } });
  });
  await assert.rejects(fetchRetiroStatus({ clock }), /Expired park status response/);
});

test("a direct alert can expire during the download even with a lagging browser clock", async t => {
  let elapsed = 0;
  t.mock.method(performance, "now", () => elapsed);
  const { clock, requests } = mockDirectCheck(t, () => slowDownload(madrid(1), () => { elapsed += 2100; }));
  await assert.rejects(fetchRetiroStatus({ clock }), /Expired park status response/);
  assert.deepEqual(requests, ["/api/status", "sigma.madrid.es"]);
});

test("response headers can prove expiry even when the browser's time estimate lags", async t => {
  const checkedAt = Date.parse(cachedReading.updated_at);
  const clock = { earliest: () => checkedAt + 58_500, latest: () => checkedAt + 59_900 };
  const headers = new Headers({ Date: "Fri, 14 Aug 2026 10:00:00 GMT", Age: "59" });
  t.mock.method(globalThis, "fetch", async () => Response.json(cachedReading, { headers }));
  assert.deepEqual(await fetchRetiroStatus({ clock }), cachedReading);
  headers.set("Age", "61");
  await assert.rejects(fetchRetiroStatus({ clock }), /Expired park status response/);
  headers.delete("Date");
  await assert.rejects(fetchRetiroStatus({ clock }), /Expired park status response/);
  headers.set("Age", "58");
  headers.set("Date", "Fri, 14 Aug 2026 10:00:58 GMT");
  assert.deepEqual(await fetchRetiroStatus({ clock }), cachedReading);
  headers.delete("Age");
  headers.set("Date", "Fri, 14 Aug 2026 10:01:01 GMT");
  await assert.rejects(fetchRetiroStatus({ clock }), /Expired park status response/);
});

function mockDelayedCacheHits(t: TestContext, ...delaysMs: number[]) {
  const checkedAt = Date.parse(cachedReading.updated_at);
  let elapsed = 0;
  const requests: string[] = [];
  t.mock.method(performance, "now", () => elapsed);
  t.mock.method(globalThis, "fetch", async (url: string) => {
    const delay = delaysMs[requests.length];
    assert.ok(delay !== undefined, "unexpected extra status request");
    requests.push(url);
    elapsed += delay;
    return Response.json(cachedReading, { headers: { Age: "59" } });
  });
  const clock = (earliest: number, latest: number) => ({
    earliest: () => checkedAt + earliest + elapsed,
    latest: () => checkedAt + latest + elapsed,
  });
  return { clock, requests };
}

test("a cached reading can expire before the response headers reach a lagging browser", async t => {
  const { clock } = mockDelayedCacheHits(t, 2000, 2000);
  // The CDN sent the response at 59 seconds. The browser's lower clock
  // estimate lags by three seconds and cannot establish expiry by itself.
  await assert.rejects(fetchRetiroStatus({
    clock: clock(56_000, 59_000),
  }), /Expired park status response/);
});

test("whole-second Age cannot prove a 59.8-second reading survived 500 ms of transit", async t => {
  const { clock } = mockDelayedCacheHits(t, 500, 500);
  await assert.rejects(fetchRetiroStatus({
    clock: clock(58_000, 59_800),
  }), /Expired park status response/);
});

test("a slow outbound request does not invalidate a reply known to be fresh", async t => {
  const { clock, requests } = mockDelayedCacheHits(t, 2000);
  const reading = await fetchRetiroStatus({ clock: clock(56_900, 57_100) });
  assert.deepEqual(reading, cachedReading);
  assert.deepEqual(requests, ["/api/status"]);
});

test("the confirmation waits out the final cache second on the same key", async t => {
  const checkedAt = Date.parse(cachedReading.updated_at);
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: checkedAt + 59_000 });
  const requests: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string) => {
    requests.push(url);
    if (Date.now() < checkedAt + 60_000) {
      return Response.json(cachedReading, { headers: { Age: "59" } });
    }
    const refreshed = { ...cachedReading, updated_at: new Date().toISOString() };
    return Response.json(refreshed, { headers: { Age: "0" } });
  });
  const clock = { earliest: Date.now, latest: () => Date.now() + 2000 };
  const poll = fetchRetiroStatus({ clock });
  setImmediate(() => t.mock.timers.tick(1000));
  assert.equal((await poll).updated_at, "2026-08-14T10:01:00.000Z");
  assert.deepEqual(requests, ["/api/status", "/api/status"]);
});

test("sleep during a poll requires a new check before correcting the schedule", async t => {
  const checkedAt = Date.parse(cachedReading.updated_at);
  t.mock.timers.enable({ apis: ["Date"], now: checkedAt + 58_000 });
  t.mock.method(performance, "now", () => 0);
  let requests = 0;
  t.mock.method(globalThis, "fetch", async () => {
    if (++requests === 1) {
      t.mock.timers.tick(3500);
      return Response.json(cachedReading, { headers: { Age: "58" } });
    }
    return Response.json({ ...cachedReading, updated_at: new Date().toISOString() });
  });
  const clock = { earliest: () => checkedAt + 58_000, latest: () => Infinity };
  assert.equal((await fetchRetiroStatus({ clock })).updated_at, "2026-08-14T10:01:01.500Z");
  assert.equal(requests, 2);
});

test("a cached reading can expire while its response body downloads", async t => {
  let elapsed = 0;
  t.mock.method(performance, "now", () => elapsed);
  t.mock.method(globalThis, "fetch", async () => slowDownload(cachedReading, () => { elapsed += 2100; }));
  const clock = {
    earliest: () => Date.parse(cachedReading.updated_at) + 56_000 + elapsed,
    latest: () => Date.parse(cachedReading.updated_at) + 59_000 + elapsed,
  };
  await assert.rejects(fetchRetiroStatus({ clock }), /Expired park status response/);
});

test("failed and malformed API replies cannot become a successful poll", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse(cachedReading.updated_at) });
  let reply = Response.json(cachedReading, { status: 502 });
  t.mock.method(globalThis, "fetch", async () => reply);
  await assert.rejects(fetchRetiroStatus(), /HTTP 502/);

  reply = new Response("broken JSON");
  await assert.rejects(fetchRetiroStatus(), SyntaxError);

  for (const body of [
    {},
    ...[null, 0, "3", 3.5, 7].map(code => ({ ...cachedReading, code })),
    { ...cachedReading, status: "closed" },
    { ...cachedReading, updated_at: "invalid" },
    { ...cachedReading, updated_at: "0" },
    { ...cachedReading, observations: {} },
  ]) {
    reply = Response.json(body);
    await assert.rejects(fetchRetiroStatus(), /Invalid park status response/, JSON.stringify(body));
  }
});

test("server simulations forward only mock and code to a separate URL", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse(cachedReading.updated_at) });
  const requests: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string | URL) => {
    requests.push(String(url));
    return Response.json(cachedReading);
  });
  const origin = "https://example.org";
  await fetchRetiroStatus({ origin, search: "?mock=true&code=3&utm_source=test" });
  await fetchRetiroStatus({ origin, search: "?mock=unavailable" });
  assert.deepEqual(requests, [
    origin + "/api/status?mock=true&code=3",
    origin + "/api/status?mock=unavailable",
  ]);
});

test("HEAD returns GET status and cache headers without a body on success or failure", async t => {
  let code = 3;
  const url = await serve(t, async () => Response.json(madrid(code)));
  for (code of [3, 0]) {
    const get = await request(url);
    const head = await request(url, { method: "HEAD" });
    assert.equal(head.status, get.status);
    for (const header of ["content-type", "cache-control", "vercel-cdn-cache-control", "access-control-allow-origin"]) {
      assert.equal(head.headers.get(header), get.headers.get(header));
    }
    assert.equal(await head.text(), "");
  }
});

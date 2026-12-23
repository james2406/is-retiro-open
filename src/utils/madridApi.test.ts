import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { fetchRetiroStatus } from "./madridApi";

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

const pageTime = Date.parse("2026-08-14T10:00:00Z");
function mockDirectCheck(t: TestContext, feed: () => Response) {
  t.mock.timers.enable({ apis: ["Date"], now: pageTime });
  const requests: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    requests.push(new URL(url).hostname);
    assert.equal(init.cache, "no-store");
    assert.equal(init.credentials, "omit");
    assert.equal(init.referrerPolicy, "no-referrer");
    assert.equal(init.redirect, "error");
    return feed();
  });
  return { now: Date.now, requests };
}

test("a direct check needs a readable Age or an explicit no-store directive", async t => {
  const headers = new Headers();
  const { now } = mockDirectCheck(t, () => Response.json(madrid(1), { headers }));
  const unavailable = () => assert.rejects(fetchRetiroStatus({ now }), /Cannot verify Madrid alert freshness/);
  await unavailable();
  headers.set("Date", new Date().toUTCString()); // A proxy can refresh Date independently.
  await unavailable();
  for (const age of ["", "invalid", "-1", "0.5"]) {
    headers.set("Age", age);
    await unavailable();
  }
  headers.set("Age", "0");
  assert.equal((await fetchRetiroStatus({ now })).code, 1);
  headers.delete("Age");
  headers.delete("Date");
  for (const policy of ["no-cache", "x-no-store", 'private="foo, no-store, bar"', "public, \u00a0no-store"]) {
    headers.set("Cache-Control", policy);
    await unavailable();
  }
  headers.set("Cache-Control", "max-age=0, NO-STORE, no-cache");
  assert.equal((await fetchRetiroStatus({ now })).code, 1);
});

test("a direct check rejects an expired Madrid alert even if only one of Date or Age is visible", async t => {
  const headers = new Headers({ Age: "120" });
  const { now } = mockDirectCheck(t, () => Response.json(madrid(1), { headers }));
  await assert.rejects(fetchRetiroStatus({ now }), /Expired park status response/);
  headers.delete("Age");
  headers.set("Cache-Control", "no-store");
  headers.set("Age", "120.5");
  await assert.rejects(fetchRetiroStatus({ now }), /Expired park status response/);
  headers.delete("Age");
  headers.set("Date", "Fri, 14 Aug 2026 09:58:00 GMT");
  await assert.rejects(fetchRetiroStatus({ now }), /Expired park status response/);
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

test("a direct alert with only a whole-second Age cannot certify the final half second", async t => {
  let elapsed = 0;
  t.mock.method(performance, "now", () => elapsed);
  const { now } = mockDirectCheck(t, () => {
    elapsed += 500;
    t.mock.timers.tick(500);
    return Response.json(madrid(1), { headers: { Age: "59" } });
  });
  await assert.rejects(fetchRetiroStatus({ now }), /Expired park status response/);
});

test("a direct alert can expire during the download even with a lagging browser clock", async t => {
  let elapsed = 0;
  t.mock.method(performance, "now", () => elapsed);
  const { now, requests } = mockDirectCheck(t, () => slowDownload(madrid(1), () => { elapsed += 2100; }));
  await assert.rejects(fetchRetiroStatus({ now }), /Expired park status response/);
  assert.deepEqual(requests, ["sigma.madrid.es"]);
});

test("the older visible Date or Age determines the Madrid check time", async t => {
  const headers = new Headers({ Date: "Fri, 14 Aug 2026 09:59:50 GMT", Age: "2" });
  mockDirectCheck(t, () => Response.json(madrid(3), { headers }));
  const now = () => pageTime;
  assert.equal((await fetchRetiroStatus({ now })).updated_at, "2026-08-14T09:59:50.000Z");
  headers.set("Age", "15");
  assert.equal((await fetchRetiroStatus({ now })).updated_at, "2026-08-14T09:59:45.000Z");
});

test("the ten-second deadline covers a stalled response body", { timeout: 2000 }, async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let aborted = false;
  t.mock.method(globalThis, "fetch", async (_url: string, init: RequestInit) => {
    const body = new ReadableStream({
      start(controller) {
        init.signal?.addEventListener("abort", () => {
          aborted = true;
          controller.error(init.signal?.reason);
        });
      },
    });
    return new Response(body, { headers: { "Cache-Control": "no-store" } });
  });
  const result = fetchRetiroStatus({ now: () => pageTime });
  await new Promise(resolve => setImmediate(resolve));
  t.mock.timers.tick(9_999);
  assert.equal(aborted, false);
  t.mock.timers.tick(1);
  assert.equal(aborted, true);
  await assert.rejects(result);
});

test("direct checks preserve alert codes and map Madrid code 7 to 6", async t => {
  const cases = [
    [1, 1, "open"], [2, 2, "open"], [3, 3, "open"], [4, 4, "restricted"],
    [5, 5, "closed"], [6, 6, "closed"], [7, 6, "closed"],
  ];
  let alert: unknown;
  const { now } = mockDirectCheck(t, () => Response.json(madrid(alert), { headers: { Age: "0" } }));
  for (const [input, code, status] of cases) {
    alert = input;
    const reading = await fetchRetiroStatus({ now });
    assert.deepEqual([reading.code, reading.status], [code, status]);
  }
});

test("only Madrid’s two reopening instructions are presented", async t => {
  let guidance: unknown;
  const { now } = mockDirectCheck(t, () => Response.json(madrid(7, guidance), { headers: { Age: "0" } }));
  for (const [input, expected] of [
    [1, 1], [2, 2], [null, undefined], [undefined, undefined],
    [0, undefined], [3, undefined], ["1", undefined], [1723629600000, undefined],
  ]) {
    guidance = input;
    const reading = await fetchRetiroStatus({ now });
    assert.equal(reading.reopening_guidance, expected);
    assert.equal(reading.observations, "Obras en el estanque");
  }
});

test("direct checks never infer open from an unusable Madrid response", async t => {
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
  const { now } = mockDirectCheck(t, () => {
    const next = failures.shift();
    if (!next) throw new Error("offline");
    next.headers.set("Cache-Control", "no-store");
    return next;
  });
  const count = failures.length + 1; // Last request simulates transport failure.
  for (let i = 0; i < count; i++) await assert.rejects(fetchRetiroStatus({ now }));
});

for (const [reason, init] of [
  ["missing freshness evidence", {}],
  ["an expired reading", { headers: { Age: "120" } }],
  ["an HTTP error", { status: 503, headers: { Age: "0" } }],
] as const) {
  test("rejecting " + reason + " aborts the pending download before another check", { timeout: 2000 }, async t => {
    let download: AbortSignal | null | undefined;
    t.mock.method(globalThis, "fetch", async (_url: string, { signal }: RequestInit) => {
      download = signal;
      return new Response(new ReadableStream(), init);
    });
    await assert.rejects(fetchRetiroStatus({ now: () => pageTime }));
    assert.equal(download?.aborted, true);
  });
}

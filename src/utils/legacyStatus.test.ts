import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import test, { type TestContext } from "node:test";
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

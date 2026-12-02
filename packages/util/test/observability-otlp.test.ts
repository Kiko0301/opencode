import { expect, test } from "bun:test"
import { Effect, Layer, Logger, Tracer } from "effect"
import { FetchHttpClient } from "effect/http"
import { OtlpExporter, OtlpSerialization } from "effect/observability"
import { Otlp } from "../src/observability/otlp.js"

test.each(
  (["logs", "traces"] as const).flatMap((kind) => [
    {
      kind,
      name: "percent-encoded values",
      headers: "authorization=Bearer%20test-token,x-equals=a=b,x-encoded=%2C%3D%25%2B,x-plus=a+b",
      expected: {
        authorization: "Bearer test-token",
        "x-equals": "a=b",
        "x-encoded": ",=%+",
        "x-plus": "a+b",
      },
    },
    {
      kind,
      name: "valid headers alongside malformed entries",
      headers: "x-valid=present,x-bad=%ZZ,broken, x-trim = trimmed ,=empty-key",
      expected: { "x-valid": "present", "x-trim": "trimmed" },
    },
  ]),
)("exports $kind with $name", async (input) => {
  const received: Record<string, string>[] = []
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request) {
      await request.arrayBuffer()
      expect(new URL(request.url).pathname).toBe(`/v1/${input.kind}`)
      received.push(Object.fromEntries(request.headers))
      return Response.json({})
    },
  })

  try {
    const options = {
      endpoint: server.url.origin,
      headers: input.headers,
    }
    const app = { client: "test", version: "1.0.0", channel: "local" }
    const layer =
      input.kind === "traces"
        ? Otlp.tracingLayer(options, app)
        : Logger.layer(Otlp.loggers(options, app)).pipe(
            Layer.provide(OtlpSerialization.layerJson),
            Layer.provide(FetchHttpClient.layer),
            Layer.provide(OtlpExporter.layerFlusher),
          )
    const write =
      input.kind === "traces"
        ? Effect.service(Tracer.Tracer).pipe(Effect.withSpan("header-test"), Effect.as(undefined))
        : Effect.logInfo("header-test")
    await write.pipe(Effect.provide(layer), Effect.scoped, Effect.runPromise)

    expect(received).toHaveLength(1)
    expect(received[0]).toMatchObject(input.expected)
    expect(received[0]).not.toHaveProperty("x-bad")
    expect(received[0]).not.toHaveProperty("broken")
  } finally {
    server.stop(true)
  }
})

test("exports a span through the configured OTLP trace endpoint", async () => {
  const requests: unknown[] = []
  const headers: string[] = []
  const paths: string[] = []
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request) {
      paths.push(new URL(request.url).pathname)
      headers.push(request.headers.get("x-otel-test") ?? "")
      requests.push(await request.json())
      return Response.json({})
    },
  })

  try {
    const tracing = Otlp.tracingLayer(
      { endpoint: server.url.origin, headers: "x-otel-test=present" },
      { client: "test", version: "1.0.0", channel: "local" },
    )
    const tracer = await Effect.service(Tracer.Tracer).pipe(
      Effect.withSpan("otlp-smoke"),
      Effect.provide(tracing),
      Effect.scoped,
      Effect.runPromise,
    )
    expect(tracer.context).toBeUndefined()

    expect(requests).toHaveLength(1)
    expect(paths).toEqual(["/v1/traces"])
    expect(headers).toEqual(["present"])
    expect(requests[0]).toMatchObject({
      resourceSpans: [
        {
          resource: {
            attributes: expect.arrayContaining([{ key: "service.name", value: { stringValue: "opencode" } }]),
          },
          scopeSpans: [{ spans: [expect.objectContaining({ name: "otlp-smoke" })] }],
        },
      ],
    })
  } finally {
    server.stop(true)
  }
})

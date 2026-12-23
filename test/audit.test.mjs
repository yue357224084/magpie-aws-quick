import { afterAll, beforeAll, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { spawnSync } from "node:child_process"
import plugin from "../index.mjs"
import * as oauth from "../plugin/oauth.mjs"
import * as upstream from "../plugin/upstream.mjs"
import * as qbs from "../plugin/qbs.mjs"
import * as wire from "../plugin/wire.mjs"
import { parseClientToolCalls, BridgeStream } from "../plugin/toolbridge.mjs"
import { turnEvents } from "../gateway/sse.mjs"
import * as anthropic from "../gateway/anthropic.mjs"
import * as responses from "../gateway/responses.mjs"
import { importLink } from "../gateway/ccswitch.mjs"
import { LABEL } from "../gateway/service.mjs"
import { openCommand } from "../gateway/open.mjs"
import { startMock } from "./mock-upstream.mjs"

const info = { email: "synthetic-user", userName: "", displayName: "", userArn: "", awsAccountId: "" }
const tokens = { accessToken: "access-0", refreshToken: "refresh-0", idToken: "test-token", expiresIn: 3600 }
const tool = { name: "write_file", arguments: { path: "demo.txt", content: "hello" } }
const allowed = new Set([tool.name])
const marked = (value) => `<client_tool_call>${JSON.stringify(value)}</client_tool_call>`
let sharedMock
beforeAll(() => { sharedMock = startMock() })
afterAll(async () => { await sharedMock.stop(); oauth.setEndpoints() })

test("credentials cannot be sent to customer-hosted AWS domains or arbitrary WebSockets", () => {
  oauth.setEndpoints()
  for (const host of ["bucket.s3.amazonaws.com", "api.execute-api.us-east-1.amazonaws.com", "ec2-1-2-3-4.compute.amazonaws.com", "evil.example"]) {
    expect(() => oauth.checkedEndpoint(`https://${host}/token`)).toThrow()
    expect(() => upstream.dialInfo({ jwt: "test-token", wsHost: host, provider: "social" })).toThrow()
  }
  expect(() => upstream.dialInfo({ jwt: "test-token", wsHost: "oidc.us-east-1.amazonaws.com", wsPath: "https://evil.example/ws", provider: "social" })).toThrow()
  expect(() => oauth.sessionFields({ quickProvider: "social", stage: "prod", tenantUrl: "http://evil.example:8080" }, tokens, info)).toThrow()
})

test("all built-in discovery and personal data-plane destinations pass the service allowlist", () => {
  oauth.setEndpoints()
  for (const stage of ["prod", "beta", "integ", "dev"]) {
    for (const provider of ["social", "enterprise"])
      for (const region of ["us-east-1", "eu-west-1"])
        expect(() => oauth.checkedEndpoint(oauth.discoveryURL(provider, stage, region, "test-nonce", 18080, "1.2.4660"))).not.toThrow()
    const auth = oauth.sessionFields({ quickProvider: "social", stage }, tokens, info)
    expect(() => upstream.dialInfo({ jwt: auth.idToken, wsHost: auth.wsHost, provider: "social" })).not.toThrow()
    expect(() => oauth.checkedEndpoint(`https://oidc.${auth.region || "us-east-1"}.amazonaws.com/token`)).not.toThrow()
  }
})

test("endpoint overrides are scoped across overlapping asynchronous plugin work", async () => {
  expect(typeof oauth.withEndpoints).toBe("function")
  const origins = ["http://127.0.0.1:39100", "http://127.0.0.1:39101"]
  await Promise.all(origins.map((own, i) => oauth.withEndpoints({ oidcBase: own }, async () => {
    await new Promise((r) => setTimeout(r, i ? 5 : 15))
    expect(oauth.checkedEndpoint(own + "/token").origin).toBe(own)
    expect(() => oauth.checkedEndpoint(origins[1 - i] + "/token")).toThrow()
  })))
  expect(() => oauth.checkedEndpoint(origins[0] + "/token")).toThrow()
})

test("a discovery response cannot redirect a Gateway token to an untrusted cell", async () => {
  sharedMock.state.cellHost = "wss://evil.example"
  const origin = sharedMock.url
  oauth.setEndpoints({ dataPlaneUrl: origin })
  try { expect(await qbs.cellHost({ tenantUrl: origin, access: "access-0" })).toBe("") }
  finally { sharedMock.state.cellHost = ""; oauth.setEndpoints() }
})

test("mixed known/unknown calls preserve the rejected marker", () => {
  const unknown = marked({ name: "unknown_tool", arguments: {} })
  const result = parseClientToolCalls(marked(tool) + "\n" + unknown, allowed)
  expect(result.replies).toHaveLength(1)
  expect(result.text).toBe(unknown)
})

test("complete inline examples and fenced JSON are never executed", () => {
  const template = { name: tool.name, arguments: { content: "const value = `sample`;" } }
  for (const text of ["Example: `" + marked(tool) + "`", "Example: ``" + marked(tool) + "``", "Example: `" + marked(template) + "`", 'Example: `<invoke name="write_file"><parameter name="content">`sample`</parameter></invoke >`', "Example: `<client_tool_call>\n" + JSON.stringify(tool, null, 2) + "\n</client_tool_call>`", "```json\n" + JSON.stringify(tool) + "\n```", "~~~json\n" + JSON.stringify(tool) + "\n~~~"]) {
    expect(parseClientToolCalls(text, allowed)).toEqual({ text, replies: [] })
    let shown = ""
    const stream = new BridgeStream(allowed, (s) => { shown += s })
    for (const c of text) stream.push(c)
    expect(stream.finish()).toEqual([])
    expect(shown).toBe(text)
  }
})

test("stray prose and fenced backticks cannot pair with tool argument data", () => {
  const value = { name: tool.name, arguments: { path: "demo.js", content: "export const value = `sample`;" } }
  const forms = [marked(value), marked(value).replaceAll("client_tool_call", "tool_call"), `<invoke name="write_file"><parameter name="path">demo.js</parameter><parameter name="content">${value.arguments.content}</parameter></invoke>`]
  for (const prefix of ["Note: don`t worry.\n", "Note: `\n \t\n", "~~~text\n`\n~~~\n", "```text\n`\n```\n"]) for (const form of forms) {
    const text = prefix + form
    const parsed = parseClientToolCalls(text, allowed)
    expect(parsed.replies).toHaveLength(1)
    expect(JSON.parse(parsed.replies[0].arguments)).toEqual(value.arguments)
    let shown = ""
    const stream = new BridgeStream(allowed, (s) => { shown += s })
    for (const c of text) stream.push(c)
    const calls = stream.finish()
    expect(calls).toHaveLength(1)
    expect(JSON.parse(calls[0].arguments)).toEqual(value.arguments)
    expect(shown.trim()).toBe(prefix.trim())
  }
})

test("an explicitly ended malformed marker does not swallow the next independent call", () => {
  const broken = '<client_tool_call>{"name":"write_file","arguments":{"content":"broken</client_tool_call>'
  const result = parseClientToolCalls(broken + "\n" + marked(tool), allowed)
  expect(result.replies).toHaveLength(1)
  expect(JSON.parse(result.replies[0].arguments)).toEqual(tool.arguments)
  expect(result.text).toBe(broken)
})

test("a missing outer closer plus trailing comma and ASCII controls are repaired without changing values", () => {
  const comma = '<client_tool_call>{"name":"write_file","arguments":{"path":"a","content":"b"},</client_tool_call>'
  expect(parseClientToolCalls(comma, allowed).replies).toHaveLength(1)
  const content = "a" + String.fromCharCode(1, 8, 12, 31) + "b"
  const raw = '<client_tool_call>{"name":"write_file","arguments":{"content":"' + content + '"}}</client_tool_call>'
  expect(JSON.parse(parseClientToolCalls(raw, allowed).replies[0].arguments).content).toBe(content)
})

test("event stream CRCs and CBOR depth/prototype boundaries are checked", () => {
  const frame = wire.eventStreamEncode({}, "hello")
  const corruptPrelude = frame.slice(); corruptPrelude[8] ^= 1
  const corruptBody = frame.slice(); corruptBody[12] ^= 1
  expect(() => wire.eventStreamDecodeAll(corruptPrelude)).toThrow(/CRC/i)
  expect(() => wire.eventStreamDecodeAll(corruptBody)).toThrow(/CRC/i)
  const deep = Uint8Array.from([...Array(70).fill(0x81), 0xf6])
  expect(() => wire.cborDecode(deep)).toThrow(/depth/i)
  const decoded = wire.cborDecode(wire.cborEncode(JSON.parse('{"__proto__":{"polluted":true}}')))
  expect(Object.hasOwn(decoded, "__proto__")).toBe(true)
  expect({}.polluted).toBeUndefined()
})

const errorStream = (code) => new Response(`data: ${JSON.stringify({ error: { message: "synthetic refusal", type: code, code } })}\n\ndata: [DONE]\n\n`, { headers: { "content-type": "text/event-stream" } })
const streamData = async (response) => (await response.text()).split("\n").filter((s) => s.startsWith("data: ")).map((s) => JSON.parse(s.slice(6)))

test("streamed errors retain their code through both API conversions", async () => {
  for (const code of ["content_filter", "rate_limit_exceeded", "invalid_request_error"]) {
    const events = []
    for await (const e of turnEvents(errorStream(code))) events.push(e)
    expect(events[0].code).toBe(code)
    const a = await streamData(await anthropic.fromChat(errorStream(code), { model: "smart", chat: { stream: true }, thinking: false }))
    expect(a.find((e) => e.type === "error").error.code).toBe(code)
    const r = await streamData(await responses.fromChat(errorStream(code), responses.toChat({ model: "smart", input: "hi", stream: true })))
    expect(r.find((e) => e.type === "response.failed").response.error.code).toBe(code)
    const refused = () => Response.json({ error: { message: "synthetic refusal", type: code, code } }, { status: code === "rate_limit_exceeded" ? 429 : 400 })
    expect((await (await anthropic.fromChat(refused(), { model: "smart", chat: { stream: false } })).json()).error.code).toBe(code)
    expect((await (await responses.fromChat(refused(), responses.toChat({ model: "smart", input: "hi" }))).json()).error.code).toBe(code)
  }
})

test("a failed credential save does not discard or repeatedly rotate the renewed token", async () => {
  const mock = startMock()
  let saves = 0
  let latest
  const client = { auth: { set: async ({ body }) => { saves++; latest = body; await new Promise((r) => setTimeout(r, 10)); throw new Error("synthetic storage failure") } } }
  const opts = { oidc_base: mock.url, discovery_url: mock.url + "/sn", data_plane_url: mock.url }
  const hooks = await plugin.server({ client }, opts)
  const auth = { ...oauth.withEndpoints({ dataPlaneUrl: mock.url }, () => oauth.sessionFields({ quickProvider: "social", stage: "prod", tenantUrl: mock.url, clientId: "mock-client", deviceId: "11111111-1111-4111-8111-111111111111" }, tokens, info)), expires: 1 }
  mock.state.rejectToken = auth.idToken
  try {
    const loader = await hooks.auth.loader(async () => auth)
    const send = async () => {
      const response = await loader.fetch("https://aws-quick.invalid/v1/chat/completions", { method: "POST", body: JSON.stringify({ model: "fast", messages: [{ role: "user", content: "saved token test" }] }) })
      return { status: response.status, body: await response.json() }
    }
    expect((await send()).status).toBe(200)
    for (const result of await Promise.all([send(), send(), send()])) expect(result.status).toBe(200)
    expect(mock.state.refreshes).toBe(1)
    expect(saves).toBe(2)
    const rotated = latest.refresh
    // Advance only the synthetic cached record, without an hour-long test.
    latest.expires = 1
    mock.state.refreshFailure = 503
    const turns = mock.state.turns.length
    for (let i = 0; i < 2; i++) {
      const failed = await send()
      expect(failed.status).toBe(502)
      expect(failed.body.error.code).toBe("upstream_error")
    }
    expect(mock.state.turns).toHaveLength(turns)
    expect(mock.state.refreshAttempts.slice(1)).toEqual([rotated, rotated])
    mock.state.refreshFailure = 0
    expect((await send()).status).toBe(200)
    expect(mock.state.refreshAttempts.at(-1)).toBe(rotated)
    expect(mock.state.refreshes).toBe(2)
    expect(saves).toBe(3)
  } finally { await mock.stop(); oauth.setEndpoints() }
})

test("overlapping renewals persist a rotated credential only once", async () => {
  const mock = startMock()
  let saves = 0
  const client = { auth: { set: async () => { saves++; await new Promise((r) => setTimeout(r, 10)) } } }
  const hooks = await plugin.server({ client }, { oidc_base: mock.url, data_plane_url: mock.url, stateful: false })
  const auth = { ...oauth.withEndpoints({ dataPlaneUrl: mock.url }, () => oauth.sessionFields({ quickProvider: "social", stage: "prod", clientId: "mock-client", tenantUrl: mock.url }, tokens, info)), expires: 1 }
  try {
    const loader = await hooks.auth.loader(async () => auth)
    await Promise.all([0, 1, 2].map(async (i) => {
      const response = await loader.fetch("https://aws-quick.invalid/v1/chat/completions", { method: "POST", body: JSON.stringify({ model: "fast", messages: [{ role: "user", content: "concurrent save " + i }] }) })
      expect(response.status).toBe(200)
      await response.text()
    }))
    expect(mock.state.refreshes).toBe(1)
    expect(saves).toBe(1)
  } finally { await mock.stop() }
})

test("CLI and CC Switch point to this fork without legacy global command conflicts", () => {
  const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"))
  expect(Object.keys(pkg.bin)).toEqual(["magpie-aws-quick"])
  expect(LABEL).not.toBe("com.dabinbinah.aws-quick-bridge")
  expect(new URL(importLink("codex", { base: "http://127.0.0.1:18765", apiKey: "test-key" })).searchParams.get("homepage")).toBe("https://github.com/yue357224084/magpie-aws-quick")
  const source = readFileSync(new URL("../bin/cli.mjs", import.meta.url), "utf8")
  expect(source).not.toContain('["cmd", ["/c", "start"')
})

test("Windows link opening passes one argument without a shell", () => {
  const target = importLink("codex", { base: "http://127.0.0.1:18765", apiKey: "test-key", model: "smart&echo test|other" })
  expect(openCommand(target, "win32")).toEqual(["explorer.exe", [target]])
  for (const link of ["javascript:alert(1)", "file:///etc/passwd", "https://example.com/\nother"])
    expect(() => openCommand(link, "win32")).toThrow()
})

const windowsTest = process.platform === "win32" ? test : test.skip
windowsTest("Windows native argv preserves long protocol URLs without opening an app", () => {
  const target = importLink("codex", { base: "http://127.0.0.1:18765", apiKey: "argv-smoke-only", model: '模型 & | ^ " % ' + "long".repeat(1500) })
  const [, args] = openCommand(target, "win32")
  // Check the real Windows spawn boundary, not CC Switch's import side effects.
  const child = spawnSync("node", ["-e", "process.stdout.write(JSON.stringify(process.argv.slice(1)))", "--", ...args], { encoding: "utf8", windowsHide: true })
  expect(child.status).toBe(0)
  expect(JSON.parse(child.stdout)).toEqual([target])
})

test("independent plugin instances keep their own endpoint configuration", async () => {
  const mocks = [startMock(), startMock()]
  try {
    const hooks = await Promise.all(mocks.map((mock) => plugin.server({}, { oidc_base: mock.url, data_plane_url: mock.url })))
    const auth = mocks.map((mock) => oauth.withEndpoints({ dataPlaneUrl: mock.url }, () => oauth.sessionFields({ quickProvider: "social", stage: "prod", tenantUrl: mock.url }, tokens, info)))
    await Promise.all(hooks.map(async (hook, i) => {
      const loader = await hook.auth.loader(async () => auth[i])
      const res = await loader.fetch("https://aws-quick.invalid/v1/chat/completions", { method: "POST", body: JSON.stringify({ model: "fast", messages: [{ role: "user", content: "isolated instance " + i }] }) })
      expect(res.status).toBe(200)
      await res.text()
      expect(mocks[i].state.turns).toHaveLength(1)
    }))
  } finally { await Promise.all(mocks.map((mock) => mock.stop())) }
})

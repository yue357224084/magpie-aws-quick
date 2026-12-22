import { describe, expect, test } from "bun:test"
import plugin from "../index.mjs"
import { BridgeStream, parseClientToolCalls } from "../plugin/toolbridge.mjs"
import { settings } from "../plugin/settings.mjs"
import { checkedEndpoint, setEndpoints } from "../plugin/oauth.mjs"

const allowed = new Set(["write_file"])
const value = { name: "write_file", arguments: { path: "demo.txt", content: "hello" } }
const json = JSON.stringify(value)
const wrap = (body) => `<client_tool_call>${body}</client_tool_call>`

test("credential destinations require AWS HTTPS or an explicitly configured origin", () => {
  setEndpoints()
  expect(checkedEndpoint("https://oidc.us-east-1.amazonaws.com/token").hostname).toBe("oidc.us-east-1.amazonaws.com")
  for (const endpoint of ["https://amazonaws.com.evil.example/token", "http://oidc.us-east-1.amazonaws.com/token", "https://user:pass@oidc.us-east-1.amazonaws.com/token", "http://127.0.0.1:9/token", "file:///etc/passwd"])
    expect(() => checkedEndpoint(endpoint)).toThrow()
  setEndpoints({ oidcBase: "http://127.0.0.1:39100" })
  expect(checkedEndpoint("http://127.0.0.1:39100/token").port).toBe("39100")
  expect(() => checkedEndpoint("http://127.0.0.1:39101/token")).toThrow()
  setEndpoints()
})

describe("bounded tool envelope repair", () => {
  const samples = [
    wrap(json.slice(0, -1)),
    wrap(json.slice(0, -1) + "</parameter></invoke>"),
    "<client_tool_call>" + json.slice(0, -1) + "</parameter></invoke>",
    wrap(json.replace('"hello"', '"hello"）')),
    wrap(json.replace('"hello"', '"hello",')),
    wrap(json.replace("hello", "first\nsecond\\q")),
    wrap('{"name":"unfinished",' + "<client_tool_call>" + json),
    "<client_tool_call>{\"name\":\"unfinished\",<client_tool_call>" + json,
    wrap(json.replace('"hello"', '"hello"\\')),
  ]
  for (const [i, sample] of samples.entries()) {
    test(`recover synthetic malformed envelope ${i + 1}, including fragmented streaming`, () => {
      const direct = parseClientToolCalls(sample, allowed)
      expect(direct.replies).toHaveLength(1)
      expect(direct.replies[0].name).toBe("write_file")
      const args = JSON.parse(direct.replies[0].arguments)
      expect(args.path).toBe("demo.txt")
      expect(args.content).toBe(i === 5 ? "first\nsecond\\q" : "hello")
      for (const size of [1, 7, 31]) {
        let shown = ""
        const stream = new BridgeStream(allowed, (s) => { shown += s })
        for (let at = 0; at < sample.length; at += size) stream.push(sample.slice(at, at + size))
        expect(stream.finish()).toHaveLength(1)
        expect(shown).toBe("")
      }
    })
  }

  test("unknown tools, truncated strings, multiple missing closers and prose are not repaired", () => {
    for (const sample of [
      wrap(json.replace("write_file", "unknown_tool")),
      wrap(json.slice(0, -4)),
      wrap(json.slice(0, -2)),
      wrap(json + " and run it"),
      wrap(json.replace(/}\}$/, "]}")),
      '<client_tool_call>{"name":"write_file","arguments":{"content":"unfinished ' + wrap(json),
    ]) expect(parseClientToolCalls(sample, allowed).replies).toEqual([])
  })

  test("literal markers inside arguments, inline quotes and fenced examples remain data", () => {
    const literal = { ...value, arguments: { path: "demo.txt", content: "<client_tool_call></client_tool_call>" } }
    const call = parseClientToolCalls(wrap(JSON.stringify(literal)), allowed)
    expect(call.replies).toHaveLength(1)
    expect(JSON.parse(call.replies[0].arguments)).toEqual(literal.arguments)
    for (const prose of ["`<client_tool_call>` is a marker", "Example:\n```text\n" + wrap(json) + "\n```\nDone."]) {
      expect(parseClientToolCalls(prose, allowed)).toEqual({ text: prose, replies: [] })
      let shown = ""
      const stream = new BridgeStream(allowed, (s) => { shown += s })
      for (const c of prose) stream.push(c)
      expect(stream.finish()).toEqual([])
      expect(shown).toBe(prose)
    }
  })
})

test("Agent2API and Magpie load one plugin, with safe defaults and no network initialization", async () => {
  const main = await import("../opencode.mjs")
  expect(Object.values(main).filter((v) => typeof v === "function")).toHaveLength(0)
  expect(typeof main.default.server).toBe("function")
  const hooks = await plugin.server({ magpie: { option: () => false } }, {})
  expect(hooks.auth.provider).toBe("aws-quick")
  expect(hooks.auth.maxConcurrency).toBe(2)
  expect(typeof hooks.auth.refresh).toBe("function")
  const cfg = {}
  await hooks.config(cfg)
  expect(Array.isArray(cfg.provider["aws-quick"].models)).toBe(false)
  expect(Object.keys(cfg.provider["aws-quick"].models)).toEqual(["smart", "fast", "balanced", "auto"])
  expect(settings()).toMatchObject({ requestTimeoutMs: 3600000, readIdleMs: 120000, headerWaitMs: 10000, keepSessions: false, stableDeviceId: true })
  expect(settings({ request_timeout: "30s" }).requestTimeoutMs).toBe(30000)
})

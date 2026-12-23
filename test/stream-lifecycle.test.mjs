import { expect, test } from "bun:test"
import { rejects } from "node:assert/strict"
import * as oauth from "../plugin/oauth.mjs"
import * as upstream from "../plugin/upstream.mjs"
import { chatCompletions } from "../plugin/chat.mjs"
import { settings } from "../plugin/settings.mjs"
import { startMock } from "./mock-upstream.mjs"

// Node's ordinary async assertion avoids Windows Bun 1.4.2's nested event-loop
// pump in Promise matchers after WebSocket close (oven-sh/bun#44025).
test("continuation stalls use cumulative elapsed time and intrinsic tools do not fake successful output", async () => {
  const mock = startMock()
  oauth.setEndpoints({ dataPlaneUrl: mock.url })
  const auth = oauth.sessionFields({ quickProvider: "social", stage: "prod", tenantUrl: mock.url }, {
    accessToken: "access-0", refreshToken: "refresh-0", idToken: "id-0", expiresIn: 3600,
  }, { email: "synthetic-user", userName: "", displayName: "", userArn: "", awsAccountId: "" })
  try {
    mock.state.script = () => [{ type: "thinking_delta", payload: { delta: "thinking" } }, { wait: 35 }, { type: "stream_error", payload: { message: "stream closed" } }]
    const response = await chatCompletions({ auth, body: { model: "smart", messages: [{ role: "user", content: "synthetic cumulative stall" }] }, cfg: settings({ stateful: false, stream_continuations: 1, think_only_stall: "60ms" }) })
    expect(response.status).toBe(422)
    mock.state.script = () => [{ type: "thinking_delta", payload: { delta: "thinking" } }, { type: "tool_call", payload: { tool_id: "native-1", tool_name: "web_search", arguments: {} } }]
    const cfg = settings({ read_idle: "30ms", request_timeout: "1s" })
    await rejects(upstream.chat({ session: upstream.sessionFromAuth(auth, cfg), cfg, input: { prompt: "intrinsic tool then silence", model: "smart" } }), { kind: "timeout" })
    await mock.drain()
    expect(mock.state.stops.length).toBeGreaterThan(0)
  } finally { await mock.stop(); oauth.setEndpoints() }
})

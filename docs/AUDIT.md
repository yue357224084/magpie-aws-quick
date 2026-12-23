# 审核复核与修复（2026-12-22）

复核基线为公开提交 `4d9f80aaabfe50bf4bd754def368d4e370300178`，修复范围为本仓库工作区；不涉及生产实例、数据库、发版或 Git 历史改写。

## 我的判断

外部审核的大部分代码问题属实，但不能照单全收：

- **提交邮箱泄露不成立**：基线 Author/Committer 为 GitHub noreply，未改写已发布历史。
- **已发布 CLI 因 CRLF 无法运行的判断不成立**：Git blob 的 shebang 和适配器均为 LF。Windows 本地工作区确有 CRLF，已统一并添加 `.gitattributes`；未修改 `opencode2.mjs` 的规范化内容或 MIT 许可证。
- **未闭合字符串的恢复建议不能无条件采用**：不使用 `lastIndexOf` 或在有效 JSON 字符串内直接按字面结束标记截断。坏标记本身不执行，仅在其明确结束后继续识别独立完整调用；没有可确认边界时继续拒绝。
- **旧名字不全是错误**：CLI 提示、命令别名、导入链接和 launchd 标识需要更新；原作者版权、来源链接、既有数据目录及环境变量必须保留，不能为了改名丢失账号。
- **复审的崩溃报告属实，归因不完整**：已复现单文件和多 worker 的 Segfault。仅等待服务端连接归零、复用服务器或分文件运行都不足以解决；不能把此前单次 175/175 当作稳定验收。
- **域名建议不能直接扩成共享域通配符**：个人账号内置的各 stage 数据/发现地址已覆盖；实际漏项是企业发现地址生成器使用的区域前缀 `spaceneedle-alpha/beta.amazon.com`。已补齐它，不凭举例放行 SSO、Cognito、多级 awsapps 或任意 Quick 子域。

## 已修复

1. **凭据目的地**：`plugin/oauth.mjs` 只信任 Quick/OIDC 服务域及明确配置的 origin，不再泛信任 `*.amazonaws.com` / `*.aws.dev`。校验 discovery 的授权/令牌/tenant 地址、保存的 tenant、Gateway cell、WebSocket 拨号和升级诊断；`ws_path` 不能覆盖主机。`index.mjs` 与独立网关按异步实例隔离端点设置。
2. **Windows CLI**：`gateway/open.mjs` 生成直接传给 `explorer.exe` 的参数，不经过 `cmd`；限制 HTTP(S)/CC Switch 协议并拒绝控制字符与 URL 用户信息。
3. **工具桥**：未知标记与有效调用混排时保留原文；完整行内代码、围栏与纯 JSON 围栏不执行。反引号不跨段落或围栏配对，JSON/XML 工具参数中的反引号不参与正文代码 span 判断；合法跨行示例仍不执行。显式结束的坏标记不会吞后续独立调用。修复单个外层括号加尾逗号及全部 ASCII 控制字符，仍拒绝无法辨认的字符串或多层截断。
4. **连续只思考与断流**：续写链累计计时；Quick 内置工具不视为客户端正文，只有内置工具时断流仍走失败/续写路径。
5. **令牌保存失败**：按账号/tenant/client/refresh 保存 `{ auth, saved, promise }`；刷新与保存共同单飞，已保存不重复写入。第二轮刷新失败保留最近成功旋转的 token，不回退旧凭据或发出旧 token 的聊天请求；后续仍能继续刷新和重试保存。持久化始终失败时，宿主退出后仍可能要重登。内存快照保留到宿主重载，大型长期账号池的有界淘汰尚未实现。
6. **错误码**：流式回复复用非流式失败映射；Chat、Anthropic Messages、OpenAI Responses 保留审核/限流/请求错误 code，避免全部退化为通用服务错误。
7. **包隔离与二进制边界**：更新本版 CLI/导入链接/launchd 标识，移除旧全局命令别名；校验 event-stream 两个 CRC32，CBOR 深度限制 64，字典无原型。
8. **Bun 测试崩溃**：本机与 [oven-sh/bun#44025](https://github.com/oven-sh/bun/issues/44025) 的版本/构建号一致。Promise matcher 在 WebSocket 关闭后嵌套驱动事件循环；将 14 处异步失败断言改为 Node 标准库 `assert.rejects`，保留全部失败检查。Mock 等待连接关闭并使用 `stop(false)`；产品侧停止流程、Bun 版本与运行参数未因此修改。测试入口恢复普通 `bun test`，不再依赖 worker 数或分进程来掩盖问题。

## 验证

- 新增 18 项合成回归：`test/audit.test.mjs` 17 项、`test/stream-lifecycle.test.mjs` 1 项；原有 161 项功能测试保持。模拟/代理端点必须明确配置，未放宽生产白名单。
- 本次快照在 Windows x64 / Bun 1.4.2 (`744846f84`) 上，`bun run test`（即普通 `bun test`）连续 3 次均为 **179/179、7 个文件、0 fail**，耗时 11.09 / 10.76 / 10.85 秒。
- `bun test test/audit.test.mjs` 连续 3 次 17/17；生命周期文件连续 5 次 1/1。以上是本机重复实测，不是任意 Bun 版本永不崩溃的保证。
- Windows 的 6 KB 合成 `ccswitch://` 链接经真实 Node 子进程验证为单个完整 argv，含 Unicode 和特殊字符；未实际启动 Explorer/CC Switch 或导入配置，不能宣称实机唤起已验证。
- `git diff --check`、Node CLI 版本冒烟及 npm 打包清单检查；适配器与许可证按上游 Git 的 LF 内容核对。

没有真实账号线上登录、AWS 官方认证或一小时耗费测试，不承诺不会限流/封号。私有对话、凭据和故障报文不进入本仓库。

## 后续更新（2026-12-23）

- 历史坏标记修复采用有限边界：工具参数字符串正文里未转义的 ASCII 双引号按 JSON 分隔符及后续续写判断是否结束字符串；`closingMarker`/`lastOutsideMarker` 保持严格奇偶扫描，奇数引号只做整段负载修复兜底；未闭合字符串/坏草稿内部的嵌套 `<client_tool_call>`（含普通 JSON 片段或带 `</parameter>`/`</invoke>` 的截断草稿）一律拒绝执行并保留为文字。
- 桥接回合无客户端调用、但本轮出现未获准的 Quick 自带工具 `tool_start`（`quick_tool` 事件；显式允许的自带搜索、或本轮有附件时只读附件工具除外，`file_write` 等远端写工具仍触发）或正文在句首/分句首预告本地操作（排除拒绝、完成态/“已经确认没有问题”、多行引用、问句与长文列表）时，同一线程自动追问一次（每请求最多一次），仍无调用则下一轮重发完整工具说明；追问回复单独解析（支持标记与裸 JSON），`afterTurn` 同样按首答/追问分段解析调用，流式与非流式都缓冲追问阶段，成功后才输出并以换行分隔无空白文本，失败（客户端取消除外）保留首答、丢弃线程且不输出残留文字/思考/工具调用。当前 `bun test` 196/196 通过，`git diff --check` 通过。

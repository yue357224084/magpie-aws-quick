# 安全边界

- 仅使用自己拥有或明确获授权的 Amazon Quick 账号，遵守服务条款。非官方接入可能被限制或停止服务，低并发不构成“不封号”保证。
- 默认每账号并发 2（Agent2API/Magpie），保持同一账号的稳定设备 ID。不实现轮换指纹、伪造身份或自动绕过内容审核。
- 审核拒绝不自动重发；额度/限流错误返回 429 和休息时间，账号路由与冷却由宿主负责。不创建后台轮询或耗尽额度的探测。
- OAuth 使用 state、nonce 和 PKCE；账号令牌由宿主管理。刷新与保存共同单飞，已保存不重复写入，失败不打印令牌。宿主保存失败时，新令牌保留在当前宿主内存并在后续请求重试保存；后续刷新失败不抹掉最近成功旋转的记录，不回退旧凭据。宿主退出前若始终无法保存，仍可能需要重新登录，不能承诺持久化成功。
- 凭据 HTTP 与 WebSocket 请求仅允许已识别的 Quick/OIDC HTTPS 服务域名或操作者显式配置的私有/测试 origin，并拒绝 HTTP 重定向。AWS 的 S3、API Gateway、EC2 等客户托管域名不在默认白名单内。发现回调和 Gateway cellHost 不得自行新增可信域名；不同插件实例使用独立的异步端点配置。覆盖上游地址等于信任该地址，不能填写陌生人提供的代理服务。
- 本地网关保持回环监听和 API key 校验。Linux/macOS 保留私有目录/文件权限；Windows 依赖用户目录的 NTFS ACL，POSIX chmod 并不能替代 ACL。不要放在共享目录，不要将网关公开到公网。
- `keep_sessions=false` 仅控制 Quick 会话的隐身标记，不代表 AWS、Agent2API 或 Magpie 不记录请求。附件功能会把附件及超长内容发送给选定的服务，处理敏感任务前可设置 `attachments=false`。
- 工具外壳修复不改变已识别字符串中的命令内容；不猜测未闭合字符串。宿主仍须实施工具权限、参数校验和用户确认。
- 行内代码和围栏中的完整工具示例（包括纯 JSON）不执行；反引号不跨段落或围栏配对，工具参数中的反引号不作为正文代码边界。未知工具标记保留原文。仅当坏标记明确结束、后面出现独立完整调用时继续扫描，不采用无条件寻找最后一个嵌套标记的恢复方式。

## 默认识别的服务域

- OIDC：`oidc.<region>.amazonaws.com` 及 `.com.cn`。
- 个人发现：`quick.aws.com`、`devtest.quicksuite.aws.dev`；数据节点：`<cell>.dp.appintegrations.<region>.<prod|beta|integ|dev>.plato.ai.aws.dev`。
- 企业发现：`[<region>.]quicksight.aws.amazon.com`、`[<region>.]spaceneedle-alpha.amazon.com` / `spaceneedle-beta.amazon.com`；租户/节点：单级 `<tenant>.awsapps.com`、`*.enterprise.quick.aws.com` / `.dev`。

默认仅 HTTPS/WSS、标准端口。以上是本版代码识别的模式，不是对所有企业 SSO/Gateway 的兼容性承诺。其他 IdP、多级 awsapps、SSO/signin/Cognito 或未知 cell 域名必须先核对真实端点，并通过现有端点配置显式信任所需 origin；不自动扩大 AWS 共享域白名单。

Windows 长 CC Switch 链接只验证了原生进程参数传递；实际唤起和导入需要另行确认，测试不写入用户现有客户端配置。

不要在公开 issue 上传 access/refresh token、密码、完整 OAuth 回调 URL、账号文件或未经脱敏的请求报文。敏感漏洞请使用 GitHub 私密安全报告；若仓库尚未开启私密报告，先公开请求联系方式，不要公开细节。

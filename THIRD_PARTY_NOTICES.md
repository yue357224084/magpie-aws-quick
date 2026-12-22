# 来源与许可证

## 开发基线

- [DaBinBinah/magpie-AWS-Quick-bridge](https://github.com/DaBinBinah/magpie-AWS-Quick-bridge)
- 版本：0.3.21；提交：`4fa3b6a0138b7b52238eb6714ef523d68d1cd359`。
- 原作者：DaBinBinah；Copyright © 2026 DaBinBinah。
- 主体许可证：GPL-3.0-only，全文保留在 `LICENSE`。本仓库是它的派生版本，不是独立 MIT 重写。
- 原项目注明部分实现源于 aws-quickwork-2api，本版保留这些源码来源说明。

## 对比参考

- [httpdone/magpie-aws-quick](https://github.com/httpdone/magpie-aws-quick)，0.1.25，提交 `4b0e92bdbb8d234f0cc84adc4bd777bf9b492168`，MIT。参考其凭据刷新单飞、非重试审核错误、保守并发及双宿主接口行为；未整体替换主实现。
- [salem-2007/magpie-aws-quick](https://github.com/salem-2007/magpie-aws-quick)，0.5.9，MIT。对比账号隔离与会话处理，没有恢复其旧版握手参数。
- [lizimu0/magpie-aws-quick](https://github.com/lizimu0/magpie-aws-quick)，0.1.0，MIT。仅作历史兼容性参考，没有恢复其旧版握手参数。

以上参考不是这些项目或 AWS 对本仓库的认可。

## OpenCode 2 适配器

`opencode2.mjs` 沿用上游收录的 [magpie-community/plugins](https://github.com/magpie-community/plugins) 适配器。它的 MIT 许可证保留在 `LICENSES/opencode2-MIT.txt`，与 GPL 主体分别标注。

## 本版修改

Copyright © 2026 yue357224084。新增与修改的主体代码沿用 GPL-3.0-only。公开测试仅含合成样本和上游已有模拟夹具，不包含用户的实际对话、日志或凭据。

# dsh-migrate

把一台 Mac 上的 DeepSeek Harness **一次性**搬到另一台 Mac：一个迁移包，导入时自动重写家目录路径。

## 它做什么

导出（旧机）：

- `sessions/` —— 全部会话日志（zstd JSONL）
- `attachments/` —— 图片与文件附件
- `storages/workspace.json` —— 工作区注册
- `settings.yaml` —— Host 设置
- `profiles/<name>/` —— 插件清单、patch、本地插件（`created-plugins`）
- 可选：每个工作区的实际文件（排除 `node_modules`）

导入（新机）：

- 解包后把 `/Users/旧用户` 前缀重写为当前用户的家目录
- 会话目录名、会话日志内部路径、工作区路径、profile 的 `link:` 依赖、settings 一起重写
- 已存在的同名会话绝不覆盖，跳过并在预览里报告

## 用法

设置 → **迁移助手**。

1. 旧机：勾选是否带工作区文件 → 「生成迁移包」
2. 把 `~/.dsh/migrate/dsh-migrate-*.tar.gz` 拷到新机
3. 新机：安装本插件 → 填路径 → 「预览」确认映射与会话数 → 「执行导入」
4. 导入后重装插件依赖并重启 DSH：

```sh
pnpm --dir ~/.dsh/profiles/desktop install
```

## 跨系统迁移（0.2.0）

支持 macOS ↔ Windows。导入时按目标平台转换：

- 会话目录名按 DSH 的 `projectKey` 规则重新编码（`/ \ :` 都折叠成 `-`，非法字符转 `~XXXX`）
- 会话日志里的路径逐条 JSON 改写，`/Users/jia/Desktop/a` → `C:\Users\bob\Desktop\a`
- 工作区路径、profile 的 `link:` 依赖、`settings.yaml` 一起转换
- 反向（Windows → macOS）同样适用

### Windows 侧前提

1. 系统自带 `tar.exe`（Windows 10 1803+）
2. 目标 DSH 装同版本，且能跑 `tar`、`zstd`
3. 导入后重装依赖：

```powershell
pnpm --dir $env:USERPROFILE\.dsh\profiles\desktop install
```

4. 历史记录里的旧路径会被改写为新路径；**工具调用的历史参数**不会重新执行，不影响继续对话。

### 已知限制

- 源会话的 cwd 不在旧家目录下时无法自动映射，会保持原样并在预览里警告
- 暂未在真实 Windows 上验证，首次请先在 Windows 上导入一个会话试跑

## 导入会覆盖什么

| 目标 | 行为 |
|---|---|
| 同名会话 | **跳过**，从不覆盖 |
| 附件 | 只补缺失，已有的不动 |
| 工作区注册 | 按路径合并到本机已有条目，不产生重复 |
| 工作区文件 | **默认不还原**；勾选后同名文件跳过，只新增本机没有的文件。导出时跳过 `.venv*` / `venv` / `__pycache__` / `node_modules`，符号链接复制为目标文件（Windows 无法建链接） |
| profile 配置 / settings | 覆盖，但先写 `.bak-<时间戳>` 备份 |

## 边界

- 不含 `node_modules`（架构相关，必须重装）
- 不含凭据（API key 在新机重新填写）
- `dsh-pocket` 的 PIN 不打包，重装后重新生成
- 同一个会话不要在两台机器同时写

# MiMo Claude Proxy

一个轻量级本地代理服务器，将 Anthropic Claude API 请求转发至小米 MiMo API，使 Claude Desktop（Cowork3P 配置）等工具可以无缝接入 MiMo 模型。

## 工作原理

```
Claude Desktop → localhost:8787 → MiMo API (xiaomimimo.com)
```

代理自动完成：
- 模型名映射：`claude-sonnet-4-5` → `mimo-v2.5-pro`
- 认证头注入（支持 `xkey` / `bearer` / `api-key` 三种模式）
- 流式 / 非流式响应透传
- 本地 token 估算（`/v1/messages/count_tokens`）

## 前置条件

- **Node.js** >= 18（需要内置 `fetch` 支持）
- MiMo API Key（以 `tp-` 开头）

## 快速启动

### 1. 克隆仓库

```powershell
git clone https://github.com/He1mo/mimo-claude-proxy.git
cd mimo-claude-proxy
```

### 2. 设置环境变量并启动

**PowerShell：**

```powershell
$env:MIMO_API_KEY="你的 tp- 开头完整 key"
$env:MIMO_MODEL="mimo-v2.5-pro"
$env:MIMO_AUTH_MODE="xkey"
node .\server.mjs
```

**CMD：**

```cmd
set MIMO_API_KEY=你的 tp- 开头完整 key
set MIMO_MODEL=mimo-v2.5-pro
set MIMO_AUTH_MODE=xkey
node server.mjs
```

**Bash / Linux / macOS：**

```bash
export MIMO_API_KEY="你的 tp- 开头完整 key"
export MIMO_MODEL="mimo-v2.5-pro"
export MIMO_AUTH_MODE="xkey"
node server.mjs
```

启动成功后将看到：

```
[2026-05-09T...] MiMo Claude proxy listening on http://127.0.0.1:8787
[2026-05-09T...] Model route: claude-sonnet-4-5 => mimo-v2.5-pro
[2026-05-09T...] Upstream auth mode: xkey
```

### 3. 配置 Claude Desktop

在 Claude Desktop 的 **Cowork3P 配置页** 中填写：

| 配置项 | 值 |
|--------|-----|
| **Gateway base URL** | `http://127.0.0.1:8787` |
| **Gateway auth scheme** | `xkey` |
| **Gateway API key** | `local-proxy` |
| **Gateway extra headers** | 留空 |

配置完成后即可在 Claude Desktop 中使用 MiMo 模型。

## 环境变量

| 变量 | 必填 | 默认值 | 说明 |
|------|------|--------|------|
| `MIMO_API_KEY` | **是** | — | MiMo API Key，以 `tp-` 开头 |
| `MIMO_MODEL` | 否 | `mimo-v2.5-pro` | 上游使用的模型名称 |
| `MIMO_AUTH_MODE` | 否 | `xkey` | 认证模式：`xkey`（x-api-key 头）、`bearer`（Bearer token）、`api-key`（api-key 头） |
| `PORT` | 否 | `8787` | 代理监听端口 |

## 快速测试

代理启动后，可以用 `curl` 验证：

```bash
# 测试模型列表
curl http://127.0.0.1:8787/v1/models

# 测试消息接口（非流式）
curl -X POST http://127.0.0.1:8787/v1/messages \
  -H "Content-Type: application/json" \
  -H "x-api-key: local-proxy" \
  -d '{"model":"claude-sonnet-4-5","max_tokens":32,"messages":[{"role":"user","content":"ping"}]}'
```

## 项目结构

```
mimo-claude-proxy/
├── server.mjs        # 代理服务器主程序（零依赖）
├── test-body.json    # 消息请求测试样本
├── test-count.json   # Token 计数请求测试样本
└── README.md
```

## 注意事项

- 本项目为纯 Node.js 实现，**无任何第三方依赖**
- 代理仅监听 `127.0.0.1`，不对外网暴露
- `count_tokens` 端点使用本地估算（约每 4 字符 1 token），不调用上游 API
- 请求中的 BOM 字符会被自动清除

## License

MIT

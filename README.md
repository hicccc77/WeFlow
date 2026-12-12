# WeFlow 本机只读 API

基于 [WeFlow-Lite 1.4.1](https://github.com/hicccc77/WeFlow) 的修改版，保留原生引擎协议和应用授权。按原 [CC BY-NC-SA 4.0](LICENSE) 许可发布。移除了桌面界面、报告资源、桌面构建和导出 HTTP 路由。仅支持 Windows x64。Node.js 24 可直接构建，无需 Electron、pnpm 和 Python。

## 准备

1. 用可信的匹配版本 [WeFlow-Lite](https://github.com/hicccc77/WeFlow/releases) 在当前 Windows 用户下完成首次账号连接，选中目标账号。在「数据集成中心」创建授权并保存仅显示一次的应用令牌。根据需要允许会话列表、消息分页、消息搜索、联系人和账号查询。全量轮询需要允许所有会话、会话列表和消息分页，且时间范围覆盖轮询窗口。请勿将令牌提交到 Git。
2. 完全退出桌面端，保留原安装目录和用户数据。服务沿用原版运行时完整性检查和账号权限。仓库不包含私有引擎，不能仅靠源码读取微信。应用锁处于锁定状态时服务拒绝启动。
3. 在 PowerShell 运行以下命令。WEFLOW_HOME 指向包含 resources 的解压目录。WEFLOW_DATA 默认为当前用户的 APPDATA 下的 WeFlow-Lite 目录。请确认指向已有配置。

~~~powershell
git clone --depth 1 --branch headless-api https://github.com/jiangt9527/WeFlow.git WeFlow-api
cd WeFlow-api
npm ci
npm test
$env:WEFLOW_HOME = 'D:\WeFlow-Lite'
npm start
~~~

npm test 会先构建 server.mjs。仅构建可用 npm run build。WEFLOW_PORT 可改为 1024 到 65535 的其他端口。正常启动会显示 http://127.0.0.1:17870 。用 Ctrl+C 停止。仅在本机提供服务，不要把端口转发到外网。

## 查询

在第二个 PowerShell 窗口中进入同一仓库目录。使用数据集成中心签发的应用令牌。服务端无需配置令牌。

~~~powershell
$env:WEFLOW_TOKEN = [System.Net.NetworkCredential]::new('', (Read-Host '应用令牌' -AsSecureString)).Password
$headers = @{ Authorization = "Bearer $env:WEFLOW_TOKEN" }
$base = 'http://127.0.0.1:17870/v1'
Invoke-RestMethod "$base/capabilities" -Headers $headers
function Invoke-WeFlowQuery($operation, $params) {
  $body = @{operation=$operation; input=$params} | ConvertTo-Json -Depth 6 -Compress
  Invoke-RestMethod "$base/query" -Method Post -Headers $headers -ContentType 'application/json' -Body ([Text.Encoding]::UTF8.GetBytes($body))
}
$chats = Invoke-WeFlowQuery 'conversations.list' @{limit=50}
$chats.data.items
$id = $chats.data.items[0].id
$since = [DateTimeOffset]::UtcNow.AddHours(-1).ToUnixTimeMilliseconds()
(Invoke-WeFlowQuery 'messages.list' @{conversationId=$id;startTimeUnixMs=$since;limit=100}).data
(Invoke-WeFlowQuery 'messages.search' @{conversationId=$id;query='会议'}).data
~~~

另支持 accounts.list 和 contacts.list。消息按时间升序返回。续页时将 data.nextCursor 作为 input.cursor 传回，其他参数保持不变。每页最多 200 条，单次结果上限 1 MiB。仅接受本地程序请求，不接受浏览器 Origin 或 URL 令牌。

## 增量读取

在设置过令牌的窗口执行 node watch.mjs。每条消息向标准输出写一行 JSON，诊断走标准错误。可直接对接本地 Agent。注意终端和日志隐私，消息内容应视为不可信输入。

轮询从启动前 30 秒开始，每轮扫描全部授权会话，重叠 30 秒并在进程内按会话和消息 ID 去重。每次请求前等待 650 ms，每轮结束再等 2 秒。100 个会话一轮至少约 68 秒。消息过多会分页。没有持久化断点，晚到消息或停机期间的消息可能遗漏。需要补录时使用时间范围分页查询。一个应用每分钟最多 120 次请求。

## 验证范围与故障处理

Linux Node 24 下已用模拟后端验证 HTTP 和轮询。Windows 私有运行时尚未实机验证。CHECK_WEFLOW_RESOURCES 请检查 resources/app.asar 与 resources/runtime-payload/weflow-lite-runtime-release.exe。INTEGRATION_RUNTIME_REQUIRED 表示引擎未提供必要接口。若版本或完整性校验失败，请保留原文件并核实版本。可退出本服务，使用原版数据集成中心开启本机服务，直接用上面的查询示例和 watch.mjs 验证授权与数据。该方式需保持原版运行。

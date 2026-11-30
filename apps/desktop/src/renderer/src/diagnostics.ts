// WeFlow-style troubleshooting catalog: known error codes from the onboarding
// probes and workspace operations, each with a plain-language cause and the
// single next action. Unknown codes fall back to a generic entry so the UI
// never renders a bare hex/code string without guidance.

export type Diagnosis = {
  title: string
  cause: string
  action: string
}

const CATALOG: Record<string, Diagnosis> = {
  ACCOUNT_HANDLE_NOT_OPEN: {
    title: '数据库尚未连接',
    cause: '该能力依赖已打开的微信数据库句柄；当前还没有完成“验证并连接”。',
    action: '回到「连接微信」步骤完成路径登记与密钥导入后自动恢复检测。'
  },
  ACCOUNT_HANDLE_CLOSED: {
    title: '数据库连接已关闭',
    cause: '账号句柄在检测前被关闭或切换。', action: '重新执行“验证并连接”，再刷新本页。'
  },
  ACCOUNT_NOT_SELECTED: {
    title: '尚未选择账号',
    cause: '没有可用的已选账号。',
    action: '在「连接微信」步骤选择或连接一个账号。'
  },
  ACCOUNT_NOT_READY: {
    title: '账号尚未就绪',
    cause: '账号已登记，但数据库可读性验证未完成。',
    action: '在「连接微信」中完成实际读取后再查看此能力。'
  },
  ACCOUNT_SOURCE_MISSING: {
    title: '账号的数据目录已不存在',
    cause: '该账号登记的 session 数据库文件在磁盘上已消失（例如删除了解密副本目录）。',
    action: '回到「数据库目录」重新检测并选择现存的账号目录。'
  },
  ACCOUNT_SOURCE_UNAVAILABLE: {
    title: '暂时找不到账号的数据库',
    cause: '上次检查时该账号的 session 数据库不在磁盘上（例如外接盘未挂载）。已保存的密钥仍保留。',
    action: '数据库回到原位置后重新打开 WeFlow-Lite 即可自动恢复，无需重新取钥。'
  },
  ACCOUNT_SOURCE_ACCESS_DENIED: {
    title: '系统不允许读取微信数据',
    cause: '数据库文件存在，但系统拒绝 WeFlow-Lite 读取。macOS 在开启 SIP 时会保护其他 App 的数据目录，微信数据就在其中。',
    action: '出现“WeFlow-Lite 想访问其他 App 的数据”时点允许；或在“系统设置 → 隐私与安全性 → 完全磁盘访问权限”中打开 WeFlow-Lite，然后重启 WeFlow-Lite。已保存的密钥不受影响，无需关闭 SIP。'
  },
  KEY_WORKER_BINARY_MISSING: {
    title: '取钥组件缺失',
    cause: 'alpha-key-worker 可执行文件不在预期位置，安装可能不完整。',
    action: '重新安装或完整重启 WeFlow-Lite；开发环境用 pnpm dev 全量编译一次。'
  },
  ACCOUNT_KEY_REQUIRED: {
    title: '数据库密钥未导入',
    cause: '账号当前处于锁定状态：本次没有输入 64 位密钥，或上一次导入没有生效。',
    action: '在「连接微信」步骤输入 64 位十六进制密钥，再点“验证并连接”。'
  },
  ACCOUNT_SCHEMA_PROBE_REQUIRED: {
    title: '数据库布局校验未完成',
    cause: '登记的目录还没有完成 schema 校验，不能直接打开。',
    action: '重新点“验证并连接”，让 WeFlow-Lite 完成目录校验后再打开。'
  },
  ACCOUNT_SCHEMA_PROBE_FAILED: {
    title: '数据库布局校验失败',
    cause: '目录里没有找到受支持的 session/database 布局。',
    action: '确认选择的是微信账号目录（内含 db_storage），再重新连接。'
  },
  ACCOUNT_DISABLED: {
    title: '账号已被停用',
    cause: '该账号在注册表中被标记为停用。',
    action: '移除该账号后重新登记目录并连接。'
  },
  ACCOUNT_NATIVE_OPEN_FAILED: {
    title: '原生打开数据库失败',
    cause: 'Native Host 打开数据库时失败，且没有给出更具体的原因（可能是密钥不匹配、文件被占用或组件异常）。',
    action: '先点“重新打开”重试；仍失败时从日志里找 “account native open failed” 一行的 native_code 反馈。'
  },
  ACCOUNT_NATIVE_OPEN_KEY_REJECTED: {
    title: '密钥无法解开该数据库',
    cause: '这把密钥解不开该账号的 session 数据库：常见于填成了图片密钥、别的账号或别的微信版本的密钥，或微信重新登录后密钥已变化。',
    action: '用“自动获取”重新取钥，或核对 64 位十六进制数据密钥确实属于该账号。'
  },
  ACCOUNT_NATIVE_OPEN_SOURCE_BUSY: {
    title: '数据库文件被占用',
    cause: '数据库文件正被其他程序锁定（微信正在写入，或杀毒、网盘、备份软件正在扫描该目录）。',
    action: '等待片刻或关闭占用该目录的程序后，点“重新打开”。'
  },
  ACCOUNT_NATIVE_OPEN_SOURCE_UNREADABLE: {
    title: '数据库文件无法读取',
    cause: '系统拒绝读取数据库文件：权限不足、文件只读或磁盘读写错误。',
    action: '确认 WeFlow-Lite 对微信数据目录有读取权限（不要以不同权限运行），检查磁盘后重试。'
  },
  ACCOUNT_NATIVE_OPEN_SOURCE_UNAVAILABLE: {
    title: '数据库文件不可用',
    cause: '登记的数据库文件已不存在、不是普通文件，或 WAL 状态不完整。',
    action: '确认微信数据目录仍在原位置；移动过目录时移除该账号后重新登记。'
  },
  ACCOUNT_NATIVE_OPEN_SOURCE_CHANGED: {
    title: '数据库已被替换',
    cause: 'session 数据库与登记时的指纹不同：微信重装、换号或目录被还原。',
    action: '移除该账号后重新登记目录，并重新取钥。'
  },
  ACCOUNT_NATIVE_OPEN_BACKEND_UNAVAILABLE: {
    title: '数据库引擎组件不可用',
    cause: 'SQLCipher 读取组件无法加载或初始化，通常是组件缺失、不配套或被安全软件拦截。',
    action: '用完整安装包重装 WeFlow-Lite，并为安装目录添加安全软件信任。'
  },
  ACCOUNT_NATIVE_OPEN_SCHEMA_UNSUPPORTED: {
    title: '数据库布局不受支持',
    cause: '密钥可以解开数据库，但表结构不是当前支持的微信版本布局。',
    action: '更新 WeFlow-Lite 到最新版本；仍失败请反馈微信版本号。'
  },
  ACCOUNT_NATIVE_OPEN_VAULT_UNAVAILABLE: {
    title: '已保存的密钥无法读取',
    cause: '本机密钥保险库无法解开已保存的数据密钥（保险库根密钥丢失、系统账户变化或 Windows Hello 取消）。',
    action: '重新取钥或重新输入数据密钥以覆盖保存。'
  },
  ACCOUNT_SOURCE_IDENTITY_INVALID: {
    title: '数据库目录无法识别',
    cause: '登记的目录缺少可指纹化的 session 数据库。',
    action: '选择包含 db_storage/session/session.db 的微信账号目录。'
  },
  DATABASE_KEY_CHECK_FAILED: {
    title: '密钥校验未通过',
    cause: '引擎打开数据库时密钥校验失败，通常是密钥与该数据库不匹配。',
    action: '核对密钥来源后重新输入。'
  },
  NATIVE_VAULT_SEAL_FAILED: {
    title: '密钥保险库不可用',
    cause: '密钥无法加密保存到本机保险库：保险库未配置或根密钥文件不可写。',
    action: '重启 WeFlow-Lite 重建保险库；仍失败时检查数据目录权限。'
  },
  DATABASE_KEY_IMPORT_FAILED: {
    title: '密钥导入未完成',
    cause: '取钥或导入链路返回了未分类错误，真实原因已写入终端日志。',
    action: '重试一次；持续失败时从终端日志复制完整错误并反馈。'
  },
  DATABASE_KEY_WORKER_TIMEOUT: {
    title: '自动获取超时',
    cause: '取钥工作进程在时间预算内没有完成扫描或校验。',
    action: '确认微信已登录且无高负载任务后重试；持续超时改用手工密钥。'
  },
  DATABASE_KEY_WORKER_START_FAILED: {
    title: '取钥工作进程启动失败',
    cause: 'alpha-key-worker 无法启动，可能被安全软件拦截。',
    action: '为 WeFlow-Lite 添加安全软件信任后重试。'
  },
  DATABASE_KEY_EVIDENCE_INVALID: {
    title: '取钥证据校验未通过',
    cause: '恢复出的密钥没有通过数据库实开校验，结果不可信，已自动作废。',
    action: '重试一次；持续失败说明微信版本超出支持范围，改用手工密钥。'
  },
  KEY_PROVIDER_AUTH_FAILED: {
    title: '取钥组件鉴权未通过',
    cause: '取钥组件的调用方握手未通过，可能涉及路径识别、握手信息或本机通信；具体阶段可由问题日志中的错误码定位。',
    action: '重新检测连接；仍失败时导出问题日志并反馈错误码，也可手工输入密钥。'
  },
  KEY_HELPER_NOT_ROOT_OWNED: {
    title: '系统目录不满足安装条件',
    cause: '取钥组件需要安装到一个由 root 独占的系统目录（/usr/local/libexec、/private/var/db 或 /Library/PrivilegedHelperTools 之一），而这些候选目录的上级都不满足 root 独占（组或其它用户可写）。为防止被替换，WeFlow-Lite 没有弹出授权。',
    action: '这台 Mac 的系统目录权限不适合安装取钥组件；请使用手工密钥。'
  },
  KEY_HELPER_INSTALL_FAILED: {
    title: '取钥组件安装失败',
    cause: '安装到系统目录没有完成，或安装后的文件没有通过校验。',
    action: '重试一次；持续失败改用手工密钥。'
  },
  KEY_PROVIDER_LOAD_FAILED: {
    title: '取钥组件加载失败',
    cause: 'alpha_xkey.dll 无法加载（缺失或架构不匹配）。',
    action: '用完整安装包重装 WeFlow-Lite；开发环境先 pnpm dev 全量编译。'
  },
  KEY_SCAN_NO_MATCH: {
    title: '未能从当前微信恢复密钥',
    cause: '扫描完成但没有密钥能打开该账号的数据库：微信可能刚重启或未登录目标账号。',
    action: '确认目标微信已登录并停留在前台后重试；或改用手工密钥。'
  },
  KEY_ADMIN_AUTH_FAILED: {
    title: '系统授权未通过',
    cause: '系统没有完成授权，或取钥组件无法以系统权限运行。',
    action: '确认输入的是 Mac 登录密码后重试；持续失败改用手工密钥。'
  },
  KEY_VAULT_SEAL_FAILED: {
    title: '密钥保存失败',
    cause: '取到的密钥无法加密写入本机保险库。',
    action: '重启 WeFlow-Lite 重建保险库后重试；仍失败检查数据目录权限。'
  },
  KEY_VAULT_PIPE_FAILED: {
    title: '保险库通道中断',
    cause: '与保险库的连接超时或中断，通常是系统负载或安全软件拦截。',
    action: '重试一次；持续失败重启 WeFlow-Lite。'
  },
  KEY_VAULT_TICKET_REJECTED: {
    title: '密钥存入凭证被拒绝',
    cause: '保险库拒绝了本次存入凭证，组件间状态不一致。',
    action: '重启 WeFlow-Lite 后重试。'
  },
  KEY_VAULT_SECRET_EXISTS: {
    title: '密钥已存在',
    cause: '该账号的密钥此前已保存，重复存入被拒绝。',
    action: '无需处理；直接重试连接即可复用已有密钥。'
  },
  KEY_INGEST_EXPIRED: {
    title: '密钥存入凭证已过期',
    cause: '取钥耗时超过凭证有效期，密钥已安全丢弃。',
    action: '重试一次即可。'
  },
  KEY_CANDIDATE_REJECTED: {
    title: '密钥候选被拒绝',
    cause: '恢复出的候选密钥格式未通过保险库校验。',
    action: '重试一次；持续失败改用手工密钥。'
  },
  KEY_ADMIN_AUTH_CANCELED: {
    title: '已取消系统授权',
    cause: '系统密码框被关闭，取钥没有开始，微信尚未被读取。',
    action: '重新点击“连接微信”（设置中为“自动获取”），并在系统密码框中输入 Mac 登录密码。'
  },
  KEY_CAPTURE_TIMEOUT: {
    title: '等待微信登录超时',
    cause: '授权通过后，等待时间内没有捕获到密钥。通常是没有在微信中登录该账号。',
    action: '让微信停在未登录状态，重新点击“连接微信”（设置中为“自动获取”），授权后尽快登录该账号。'
  },
  FRIDA_FAILED: { title: '取钥组件执行失败', cause: '取钥组件未完成执行，现有信息不能确定失败阶段。', action: '请导出日志，按具体阶段检查运行环境；不要反复重新生成设备身份。' },
  FRIDA_PYTHON_RESOLVE_FAILED: { title: '无法定位取钥解释器', cause: 'Frida 启动脚本对应的 Python 不可读取或不可执行。', action: '检查当前 Frida 安装环境；在同一环境重新安装 frida-tools。' },
  FRIDA_PYTHON_IMPORT_FAILED: { title: '取钥依赖加载失败', cause: '当前取钥解释器无法加载 Frida 依赖。', action: '在当前 Frida 对应的 Python 环境安装或修复 frida，避免混用多个解释器。' },
  FRIDA_ATTACH_FAILED: { title: '无法附加到微信进程取钥', cause: '取钥组件在附加微信进程时失败。', action: '检查微信是否仍在运行、附加权限和 Frida 兼容性后重试。' },
  FRIDA_PYTHON_EXITED: { title: '取钥进程提前退出', cause: '取钥进程未完成捕获就退出了。', action: '请导出日志核对退出阶段及退出码。' },
  FRIDA_PYTHON_SIGNALED: { title: '取钥进程被系统终止', cause: '取钥进程被信号中断。', action: '检查系统诊断与日志中的终止信号。' },
  FRIDA_SESSION_DETACHED: { title: '取钥连接已断开', cause: 'Frida 会话在捕获完成前断开。', action: '确认微信仍在运行后重试，并检查断开原因。' },
  FRIDA_SCRIPT_READ_FAILED: { title: '取钥脚本阶段失败', cause: '取钥脚本读取、创建或执行未成功，具体阶段见日志。', action: '检查日志对应阶段、临时目录权限和 Frida 兼容性。' },
  FRIDA_SCRIPT_CREATE_FAILED: { title: '取钥脚本阶段失败', cause: '取钥脚本读取、创建或执行未成功，具体阶段见日志。', action: '检查日志对应阶段、临时目录权限和 Frida 兼容性。' },
  FRIDA_SCRIPT_LOAD_FAILED: { title: '取钥脚本阶段失败', cause: '取钥脚本读取、创建或执行未成功，具体阶段见日志。', action: '检查日志对应阶段、临时目录权限和 Frida 兼容性。' },
  FRIDA_SCRIPT_RUNTIME_FAILED: { title: '取钥脚本阶段失败', cause: '取钥脚本读取、创建或执行未成功，具体阶段见日志。', action: '检查日志对应阶段、临时目录权限和 Frida 兼容性。' },
  FRIDA_HOOK_FAILED: { title: '取钥脚本阶段失败', cause: '取钥脚本读取、创建或执行未成功，具体阶段见日志。', action: '检查日志对应阶段、临时目录权限和 Frida 兼容性。' },
  FRIDA_MESSAGE_FAILED: { title: '取钥脚本阶段失败', cause: '取钥脚本读取、创建或执行未成功，具体阶段见日志。', action: '检查日志对应阶段、临时目录权限和 Frida 兼容性。' },
  FRIDA_SCRIPT_FAILED: { title: '取钥脚本阶段失败', cause: '取钥脚本读取、创建或执行未成功，具体阶段见日志。', action: '检查日志对应阶段、临时目录权限和 Frida 兼容性。' },
  FRIDA_SCRIPT_WRITE_FAILED: { title: '取钥脚本阶段失败', cause: '取钥脚本读取、创建或执行未成功，具体阶段见日志。', action: '检查日志对应阶段、临时目录权限和 Frida 兼容性。' },
  FRIDA_HARNESS_WRITE_FAILED: { title: '取钥脚本阶段失败', cause: '取钥脚本读取、创建或执行未成功，具体阶段见日志。', action: '检查日志对应阶段、临时目录权限和 Frida 兼容性。' },
  FRIDA_PRIVATE_DIR_FAILED: { title: '取钥脚本阶段失败', cause: '取钥脚本读取、创建或执行未成功，具体阶段见日志。', action: '检查日志对应阶段、临时目录权限和 Frida 兼容性。' },
  FRIDA_SPAWN_FAILED: { title: '取钥进程运行异常', cause: '取钥进程启动或进程间通信失败，具体阶段见日志。', action: '检查日志中的系统状态与运行环境后重试。' },
  FRIDA_PYTHON_EXEC_FAILED: { title: '取钥进程运行异常', cause: '取钥进程启动或进程间通信失败，具体阶段见日志。', action: '检查日志中的系统状态与运行环境后重试。' },
  FRIDA_PIPE_FAILED: { title: '取钥进程运行异常', cause: '取钥进程启动或进程间通信失败，具体阶段见日志。', action: '检查日志中的系统状态与运行环境后重试。' },
  FRIDA_FORK_FAILED: { title: '取钥进程运行异常', cause: '取钥进程启动或进程间通信失败，具体阶段见日志。', action: '检查日志中的系统状态与运行环境后重试。' },
  FRIDA_IO_FAILED: { title: '取钥进程运行异常', cause: '取钥进程启动或进程间通信失败，具体阶段见日志。', action: '检查日志中的系统状态与运行环境后重试。' },
  FRIDA_WAIT_FAILED: { title: '取钥进程运行异常', cause: '取钥进程启动或进程间通信失败，具体阶段见日志。', action: '检查日志中的系统状态与运行环境后重试。' },
  FRIDA_INPUT_FAILED: { title: '取钥进程运行异常', cause: '取钥进程启动或进程间通信失败，具体阶段见日志。', action: '检查日志中的系统状态与运行环境后重试。' },
  FRIDA_TIMEOUT_HOOK_NOT_INSTALLED: { title: '取钥等待超时', cause: '等待期间未安装钩子、未收到候选或候选未通过验证。', action: '按日志中的具体阶段重试；需要捕获登录过程时，先开始取钥再登录自己的微信账号。' },
  FRIDA_TIMEOUT_NO_CANDIDATE: { title: '取钥等待超时', cause: '等待期间未安装钩子、未收到候选或候选未通过验证。', action: '按日志中的具体阶段重试；需要捕获登录过程时，先开始取钥再登录自己的微信账号。' },
  FRIDA_TIMEOUT_CANDIDATES_REJECTED: { title: '取钥等待超时', cause: '等待期间未安装钩子、未收到候选或候选未通过验证。', action: '按日志中的具体阶段重试；需要捕获登录过程时，先开始取钥再登录自己的微信账号。' },
  KEY_DATABASE_PROBE_FAILED: {
    title: '数据库校验未通过',
    cause: '取到的候选密钥没有通过数据库只读校验，结果不可用。',
    action: '重试一次；持续失败请确认微信已登录该账号。'
  },
  KEY_HELPER_BUSY: {
    title: '上一次取钥仍在进行',
    cause: '上一次取钥的组件还没有结束。它会在自己的时限内退出。',
    action: '稍后再试；若持续出现，等待几分钟后重新点击“连接微信”。'
  },
  KEY_HELPER_DEPENDENCY_MISSING: {
    title: '缺少 Frida 命令行工具',
    cause: '取钥需要的 Frida 命令行工具没有找到。',
    action: '在终端执行 pip3 install --user frida-tools 后重试。'
  },
  KEY_HELPER_FAILED: {
    title: '取钥组件运行失败',
    cause: '取钥组件没有返回可用结果。',
    action: '确认微信已登录该账号后重试；持续失败请重新安装完整的 WeFlow-Lite。'
  },
  KEY_HELPER_INTEGRITY_FAILED: {
    title: '取钥组件运行失败',
    cause: '取钥组件没有返回可用结果。',
    action: '确认微信已登录该账号后重试；持续失败请重新安装完整的 WeFlow-Lite。'
  },
  KEY_HELPER_IO_FAILED: {
    title: '取钥所需的本机资源不可用',
    cause: '本机临时文件或连接暂时不可用。',
    action: '检查磁盘空间后重试；持续失败请重启 WeFlow-Lite。'
  },
  KEY_HELPER_OUTPUT_INVALID: {
    title: '取钥组件输出异常',
    cause: '取钥组件返回了无法识别的结果。',
    action: '重试一次；持续失败请重新安装完整的 WeFlow-Lite。'
  },
  KEY_HELPER_OUTPUT_TOO_LARGE: {
    title: '取钥组件输出异常',
    cause: '取钥组件返回了无法识别的结果。',
    action: '重试一次；持续失败请重新安装完整的 WeFlow-Lite。'
  },
  KEY_HELPER_PATH_INVALID: {
    title: '取钥组件运行失败',
    cause: '找不到取钥组件。',
    action: '重新安装完整的 WeFlow-Lite 后再试。'
  },
  KEY_HELPER_PROTOCOL_MISMATCH: {
    title: '取钥组件输出异常',
    cause: '取钥组件返回了无法识别的结果。',
    action: '重试一次；持续失败请重新安装完整的 WeFlow-Lite。'
  },
  KEY_HELPER_REQUEST_INVALID: {
    title: '取钥组件运行失败',
    cause: '取钥组件没有返回可用结果。',
    action: '重启 WeFlow-Lite 后重试；持续失败请重新安装完整的 WeFlow-Lite。'
  },
  KEY_HELPER_START_FAILED: {
    title: '取钥组件无法启动',
    cause: '系统授权后没有能够启动取钥组件。',
    action: '重试一次；持续失败请重新安装完整的 WeFlow-Lite。'
  },
  KEY_HELPER_TIMEOUT: {
    title: '取钥等待超时',
    cause: '在等待时间内没有捕获到密钥。macOS 需要在授权后登录该账号，Windows 需要微信保持登录。',
    action: '按当前平台的说明重新操作（“连接微信”或设置中的“自动获取”），并尽快完成授权或登录。'
  },
  KEY_HELPER_WAIT_FAILED: {
    title: '等待取钥组件时出错',
    cause: '无法等待取钥组件结束。',
    action: '重试一次；持续失败请重启 WeFlow-Lite。'
  },
  KEY_PROVIDER_OUTPUT_INVALID: {
    title: '取钥组件输出异常',
    cause: '取钥组件返回了无法识别的结果。',
    action: '重试一次；持续失败请重新安装完整的 WeFlow-Lite。'
  },
  KEY_RUNTIME_POLICY_REJECTED: {
    title: '取钥组件的运行策略已拒绝',
    cause: '组件的运行策略拒绝了本次取钥，通常是这一构建已过期或被撤回。',
    action: '安装同一发行版本的最新完整 WeFlow-Lite；重试不能改变这个结果。'
  },
  // The security host names the guard class since xkey's policy detail; a
  // host without it reports the plain code, which lists every likely cause.
  SECURITY_RUNTIME_POLICY_REJECTED: {
    title: '安全组件拒绝运行',
    cause: 'WeFlow-Lite 的安全组件在本机自检时拒绝运行。常见原因：系统时间不准；当前安装的构建已过期；装过更新的版本后又装回旧版；安全软件修改或隔离了安装目录中的程序文件；正在运行调试或分析工具。',
    action: '先开启系统“自动设置时间”并核对时区；关闭调试、注入或抓包分析类工具；把 WeFlow-Lite 安装目录加入安全软件白名单并恢复被隔离的文件；然后用最新的完整安装包覆盖安装，不要装回旧版本。'
  },
  SECURITY_RUNTIME_POLICY_REJECTED_EXPIRED: {
    title: '当前 WeFlow-Lite 构建已过期',
    cause: '每个发行版本的安全组件只在发布后的有效期内运行，这一构建已超过有效期；系统时间被调快也会出现这种情况。',
    action: '确认系统时间正确后，下载最新的完整安装包覆盖安装；重试不能改变这个结果。'
  },
  SECURITY_RUNTIME_POLICY_REJECTED_ROLLBACK: {
    title: '检测到系统时间回拨',
    cause: '本机时间早于安全组件上次记录的时间，通常是手动调慢了时钟或主板时钟异常。',
    action: '开启系统“自动设置时间”并立即同步，然后重启 WeFlow-Lite；不要把时间调回过去。'
  },
  SECURITY_RUNTIME_POLICY_REJECTED_INTEGRITY: {
    title: '安全组件的程序文件被改动',
    cause: '安装目录中的程序文件与发布时不一致，通常是安全软件修改或隔离了文件，或者安装不完整。',
    action: '把 WeFlow-Lite 安装目录加入安全软件白名单并恢复被隔离的文件，然后用最新的完整安装包重新安装。'
  },
  SECURITY_RUNTIME_POLICY_REJECTED_ANALYSIS: {
    title: '检测到调试或分析工具',
    cause: '安全组件发现本机正在运行调试器、注入或分析类工具，因此拒绝运行。',
    action: '关闭调试器、内存修改/注入和抓包分析类工具后重启 WeFlow-Lite。'
  },
  SECURITY_RUNTIME_POLICY_REJECTED_STATE: {
    title: '本机安全状态与当前版本不匹配',
    cause: '本机记录的安全状态比当前构建新，常见于装过更新的版本后又装回旧版本；本机状态损坏也会出现。',
    action: '安装最新的完整版 WeFlow-Lite，不要回退到旧版本；仍失败时复制错误码反馈。'
  },
  SECURITY_RUNTIME_POLICY_REJECTED_NOT_YET_EFFECTIVE: {
    title: '当前构建尚未生效',
    cause: '本机时间早于这一构建的生效时间，通常是系统时间被调慢或时区设置错误。',
    action: '开启系统“自动设置时间”并核对时区，然后重启 WeFlow-Lite。'
  },
  KEY_SIP_ENABLED: {
    title: '需要先关闭系统完整性保护（SIP）',
    cause: '取钥需要读取微信进程，当前 Mac 的 SIP 处于开启状态，取钥没有开始。',
    action: '关闭 SIP 后重试：Intel 芯片请重启并按住 Command+R 进入恢复模式；Apple 芯片请关机后长按电源键进入恢复模式。打开终端执行 csrutil disable，然后重启电脑。'
  },
  NATIVE_HOST_START_FAILED: {
    title: 'Native 组件启动失败',
    cause: 'alpha-native-host 无法启动，可能被安全软件拦截或安装不完整。',
    action: '用完整安装包重装 WeFlow-Lite；开发环境先 pnpm dev 全量编译。'
  },
  NATIVE_CAPTURE_TARGET_UNAVAILABLE: {
    title: '无法锁定微信进程',
    cause: 'Native 组件没有返回可用的微信采集目标：微信可能已退出或刚重启。',
    action: '确认微信正在运行且已登录后重试。'
  },
  NATIVE_INGEST_TICKET_UNAVAILABLE: {
    title: '取钥准备失败',
    cause: 'Native 组件未能签发本次密钥存入凭证。',
    action: '重试一次；持续失败重启 WeFlow-Lite。'
  },
  NATIVE_TRANSPORT_INTERRUPTED: {
    title: 'Native 通道中断',
    cause: '与 Native 组件的通信被打断，通常是组件崩溃或被第三方注入。',
    action: '重启 WeFlow-Lite；复现时用诊断目录里的日志反馈。'
  },
  NATIVE_RESPONSE_ID_MISMATCH: {
    title: 'Native 响应错位',
    cause: 'Native 组件回复与请求不匹配，通道状态已重置。',
    action: '重试一次；持续失败重启 WeFlow-Lite。'
  },
  ACCOUNT_REGISTRY_UNAVAILABLE: {
    title: '账号登记库不可用',
    cause: '本地账号登记数据读写失败（磁盘或权限问题）。',
    action: '检查数据目录所在磁盘后重启 WeFlow-Lite。'
  },
  'component.not_configured': {
    title: '所需组件尚未配置',
    cause: '当前安装缺少此操作需要的组件或服务配置；授权有效不代表组件已经就绪。',
    action: '检查安装版本与组件配置；若已有授权，请保留错误码反馈。'
  },
  'component.not_entitled': {
    title: '此操作的授权尚未确认',
    cause: '当前授权未包含此操作，或授权有效期校验未通过。',
    action: '在设置中核对现有授权状态；已有授权时请保留错误码反馈。'
  },
  'component.downloading': {
    title: '高级组件正在下载',
    cause: '首次使用或组件更新时，组件会在后台下载并校验；这次操作还没有执行。',
    action: '等下载完成后再试一次；网络较慢时可能需要一两分钟。'
  },
  'component.delivery_transport_failed': {
    title: '高级组件下载中断',
    cause: '与授权服务器的连接中断或过慢，组件没有下载完整；授权本身不受影响。',
    action: '检查网络或代理（可将授权服务器设为直连）后重试，会重新下载。'
  },
  'component.rate_limited': {
    title: '高级操作额度已用完',
    cause: '本设备在当前时段内的高级操作次数已达上限，授权服务暂不签发新的操作许可；授权本身仍然有效，这次操作没有执行。',
    action: '稍后再试；不会自动重新提交。'
  },
  'component.ack_failed': {
    title: '组件状态待核对',
    cause: '组件状态确认未完成，这个错误本身不代表消息已保存。',
    action: '先核对当前消息与组件状态，避免重复提交；保留错误码反馈。'
  },
  'component.locked': {
    title: '应用已锁定',
    cause: '应用锁开启期间高级能力通道暂停。',
    action: '解锁应用后重试。'
  },
  'component.identity_unavailable': {
    title: '设备身份未就绪',
    cause: '组件通道需要设备绑定身份，当前身份尚未建立。',
    action: '重启 WeFlow-Lite 重建设备身份后重试。'
  },
  NATIVE_WECHAT_CAPTURE_TARGET_NOT_FOUND: {
    title: '没有找到正在运行的微信',
    cause: '自动获取需要微信正在运行且已登录；当前没有识别到可用的微信主进程。',
    action: '启动并登录微信后，回到本页重新点击“自动获取密钥并连接”。'
  },
  NATIVE_WECHAT_CAPTURE_TARGET_AMBIGUOUS: {
    title: '检测到多个微信实例',
    cause: '自动获取只支持同时运行一个微信实例，避免读错账号。',
    action: '退出多余的微信，只保留目标账号所在的一个实例后重试。'
  },
  NATIVE_WECHAT_CAPTURE_TARGET_ACCESS_DENIED: {
    title: '读取微信进程被拒绝',
    cause: '系统拒绝了跨进程读取（权限或安全软件拦截）。',
    action: '以相同权限重试；被安全软件拦截时为其添加 WeFlow-Lite 信任。'
  },
  NATIVE_WECHAT_CAPTURE_TARGET_INVALID: {
    title: '微信进程目标无效',
    cause: '进程指纹校验失败，微信可能刚重启或版本不在支持清单。',
    action: '确认微信已登录后重试；持续失败改用手工密钥。'
  },
  WXPROTO_MESSAGE_CAPTURE_TIMEOUT: {
    title: '连接微信超时',
    cause: '连接准备未在等待窗口内完成，账号尚未核对。',
    action: '重新连接并按当前状态提示打开自己的个人资料或通讯录，无需发送测试消息。'
  },
  WXPROTO_TRANSPORT_TIMEOUT: {
    title: '与微信服务端通信超时',
    cause: '与微信服务端的通信未在等待时间内完成。',
    action: '确认微信可以正常联网后重试连接；若发送结果尚未确认，请先核对原任务结果。'
  },
  WXPROTO_MESSAGE_CAPTURE_SEAL_FAILED: {
    title: '保存微信连接失败',
    cause: '连接尚未保存为可用状态。',
    action: '重新连接；持续失败请导出日志。'
  },
  WXPROTO_MESSAGE_HOOK_FEATURES_UNAVAILABLE: {
    title: '当前微信连接接口不可用',
    cause: '未能找到当前连接流程必需的采集点，监听尚未就绪。',
    action: '请更新 WeFlow-Lite；持续失败请导出日志并提供微信版本。'
  },
  WXPROTO_MESSAGE_CAPTURE_NO_ACTIVITY: {
    title: '未收到可用的微信请求',
    cause: '监听已就绪，但等待期间没有取得连接所需的新请求。',
    action: '重新连接，看到操作提示后关闭并重新打开自己的个人资料或通讯录，无需发送测试消息。'
  },
  WXPROTO_MESSAGE_CAPTURE_MATERIAL_UNMATCHED: {
    title: '微信连接信息未匹配完整',
    cause: '已收到微信请求，但尚未取得完整的同会话连接信息。',
    action: '保持同一账号登录后重新连接；持续失败请导出日志并提供微信版本。'
  },
  WXPROTO_MESSAGE_CAPTURE_VERSION_UNSUPPORTED: {
    title: '微信连接格式暂不支持',
    cause: '已收到微信请求，但当前采集流程无法识别其连接格式。',
    action: '请更新 WeFlow-Lite，并反馈微信版本；重复等待或发送测试消息不能解决此问题。'
  },
  WXPROTO_MESSAGE_HOOK_HELPER_MISSING: {
    title: '采集辅助程序缺失',
    cause: '组件包里没有随包的钩子辅助程序，可能组件版本不配套。',
    action: '重启 WeFlow-Lite 让组件重新下载安装；仍失败时反馈错误码。'
  },
  WXPROTO_MESSAGE_HOOK_SPAWN_FAILED: {
    title: '无法启动采集辅助程序',
    cause: '钩子辅助程序没能启动（被安全软件拦截或系统资源问题）。',
    action: '为 WeFlow-Lite 目录添加安全软件信任后重试。'
  },
  WXPROTO_MESSAGE_HOOK_NOT_READY: {
    title: '钩子未能就绪',
    cause: '辅助程序已启动，但在微信进程内定位采集点超时（微信版本可能已更新）。',
    action: '重启微信与 WeFlow-Lite 后重试；持续失败说明微信版本暂不被支持。'
  },
  WXPROTO_MESSAGE_HOOK_MODULE_MISSING: {
    title: '目标进程没有微信主模块',
    cause: '所选微信进程不包含 Weixin.dll，通常是选到了微信的子进程。',
    action: '退出多余微信实例，只保留主进程后重试。'
  },
  WXPROTO_MESSAGE_HOOK_ATTACH_FAILED: {
    title: '附加到微信失败',
    cause: '系统拒绝把采集监听挂进微信进程（权限或安全软件拦截）。',
    action: '以相同权限重试；被安全软件拦截时为其添加 WeFlow-Lite 信任。'
  },
  WXPROTO_MESSAGE_HOOK_EXITED: {
    title: '采集辅助程序意外退出',
    cause: '钩子辅助程序在采集期间退出，微信可能重启或被保护机制干扰。',
    action: '重启微信与 WeFlow-Lite 后重试。'
  },
  SIGNED_CAPTURE_ACCOUNT_MISMATCH: {
    title: '所选微信进程不是该账号',
    cause: '所选微信进程没有打开当前账号的数据库，说明它登录的是另一个账号；微信多开时容易选错。',
    action: '退出多余的微信实例，只保留登录该账号的微信后重试。'
  },
  SIGNED_CAPTURE_ACCOUNT_BINDING_FAILED: {
    title: '无法核对微信进程归属',
    cause: '系统接口没能列出正在使用该账号数据库的进程（进程无法打开或接口不可用），这次没有采集，也没能判断该进程登录的是哪个账号。这不代表选错了账号。',
    action: '重试一次；持续失败时重启微信与 WeFlow-Lite 后再试，并保留错误码反馈。'
  },
  DATABASE_KEY_TARGET_INVALID: {
    title: '取密钥目标校验失败',
    cause: '解析到的微信进程与请求不一致。',
    action: '重试一次；持续失败改用手工密钥。'
  },
  DATABASE_KEY_ACQUISITION_FAILED: {
    title: '自动获取密钥失败',
    cause: '取钥匙链路返回了未分类错误。',
    action: '重试一次；持续失败改用手工密钥输入。'
  },
  DATABASE_KEY_ACQUISITION_REQUEST_INVALID: {
    title: '取密钥请求无效',
    cause: '请求参数没有通过校验，通常是程序内部状态问题。',
    action: '重启 WeFlow-Lite 后重试。'
  },
  ENGINE_NOT_INSTALLED: { title: '缺少连接引擎', cause: '当前安装的运行组件不完整。', action: '请安装包含完整组件的 WeFlow-Lite 版本，再点击“重试启动连接服务”。这不是账号或密钥错误。' },
  SECURITY_HOST_NOT_INSTALLED: { title: '缺少安全连接组件', cause: '当前安装的运行组件不完整。', action: '请安装包含完整组件的 WeFlow-Lite 版本，再点击“重试启动连接服务”。这不是账号或密钥错误。' },
  DATA_HOST_NOT_INSTALLED: { title: '缺少聊天读取组件', cause: '当前安装的运行组件不完整。', action: '请安装包含完整组件的 WeFlow-Lite 版本，再点击“重试启动连接服务”。这不是账号或密钥错误。' },
  ENGINE_RUNTIME_LIBRARY_MISSING: {
    title: '缺少 Visual C++ 运行库',
    cause: '连接服务启动时找不到系统运行库（vcruntime140.dll / msvcp140.dll），多见于新装或精简版 Windows。',
    action: '安装微软官方的 Visual C++ 2015–2022 运行库（x64）后重启 WeFlow-Lite，或改装最新版 WeFlow-Lite 安装包。无需修改目录或密钥。'
  },
  ENGINE_BINARY_INVALID: {
    title: '连接组件与系统架构不符',
    cause: '安装的组件与当前 Windows 的架构（x64/ARM64）不一致，或文件已损坏。',
    action: '下载与本机架构一致的 WeFlow-Lite 安装包重新安装。'
  },
  ENGINE_SPAWN_FAILED: {
    title: '连接服务被阻止启动',
    cause: '系统拒绝运行 WeFlow-Lite 的连接组件，多为杀毒软件或系统安全策略拦截。',
    action: '在杀毒软件中允许 WeFlow-Lite 安装目录后重新安装或重试；无需修改目录或密钥。'
  },
  ENGINE_CRASHED: {
    title: '连接服务启动时崩溃',
    cause: '连接组件启动过程中异常终止。',
    action: '点击“重试启动连接服务”；仍失败时把错误码反馈给开发；如能进入应用，可在 设置 › 关于与更新 › 运行日志 中开启记录后复现，并附上日志。'
  },
  ENGINE_EXITED: {
    title: '连接服务启动后退出',
    cause: '连接组件在完成启动前退出，没有报告具体原因。',
    action: '点击“重试启动连接服务”；仍失败时把错误码反馈给开发；如能进入应用，可在 设置 › 关于与更新 › 运行日志 中开启记录后复现，并附上日志。'
  },
  RUNTIME_DATA_DIR_UNWRITABLE: {
    title: '无法写入 WeFlow-Lite 数据目录',
    cause: 'WeFlow-Lite 的用户数据目录没有写入权限，或被其他程序占用/拦截。',
    action: '关闭可能拦截的安全软件后重试；仍失败时检查用户目录权限。'
  },
  RUNTIME_DATA_DIR_FULL: {
    title: '磁盘空间不足',
    cause: 'WeFlow-Lite 的用户数据目录所在磁盘已满。',
    action: '清理系统盘空间后点击“重试启动连接服务”。'
  },
  RUNTIME_DATA_DIR_PREPARE_FAILED: {
    title: '无法准备 WeFlow-Lite 数据目录',
    cause: '创建用户数据目录时出现文件系统错误。',
    action: '重试一次；仍失败时检查用户目录权限和磁盘状态。'
  },
  ENGINE_TRANSPORT_EOF: {
    title: '连接服务意外断开',
    cause: '连接组件提前关闭了通信通道。',
    action: '点击“重试启动连接服务”；仍失败时把错误码反馈给开发。'
  },
  LITE_RUNTIME_STARTUP_TIMEOUT: {
    title: '连接服务启动超时',
    cause: '组件释放、校验和启动共用的 120 秒时间已用完。',
    action: '点击“重试启动连接服务”。如果仍超时，请导出日志。'
  },
  LITE_RUNTIME_COMPONENT_REJECTED: {
    title: '运行组件校验或启动失败',
    cause: '连接服务未能通过运行组件的检查。',
    action: '导出日志并附上此错误码，以便定位失败的组件。'
  },
  ENGINE_NOT_STARTED: {
    title: '连接服务尚未启动',
    cause: 'WeFlow-Lite 的本机连接组件尚未准备好，当前不能检测或读取账号。',
    action: '点击“重试启动连接服务”；仍失败时查看错误详情，无需修改密钥。'
  },
  ENGINE_REQUEST_TIMEOUT: {
    title: '引擎响应超时',
    cause: '桌面端等待引擎回复超过了时间预算。取密钥本身是区域过滤扫描（通常秒级），超时多因进程繁忙或系统负载。',
    action: '确认微信已登录后重试一次；持续超时请重启 WeFlow-Lite。'
  },
  DESKTOP_BRIDGE_UNAVAILABLE: {
    title: 'WeFlow-Lite 桥接不可用',
    cause: '渲染层没有取得可信的 alpha 桥（preload 未就绪或窗口来源不可信）。',
    action: '重启 WeFlow-Lite；若复现，用 `pnpm dev` 重新拉起桌面端。'
  },
  ONBOARDING_PROBE_FAILED: {
    title: '检测过程异常',
    cause: '检测调用抛出了未分类错误。',
    action: '重新执行刚才的操作；仍失败时退出并重新打开 WeFlow-Lite。'
  },
  PROBE_FAILED: {
    title: '单项检测失败',
    cause: '该探针抛出未分类错误，其余项不受影响。',
    action: '重新执行失败的检测；持续失败时退出并重新打开 WeFlow-Lite。'
  },
  DATABASE_KEY_HEX_INVALID: {
    title: '数据库密钥格式不对',
    cause: '密钥必须是 64 位十六进制字符（0-9、a-f），长度恰为 64。',
    action: '核对后重新粘贴，再点“验证并连接”。'
  },
  SOURCE_DIRECTORY_CHOOSER_UNAVAILABLE: {
    title: '系统目录选择器不可用',
    cause: '当前窗口没有暴露系统目录对话框能力。',
    action: '改用手动登记路径输入框。'
  },
  SOURCE_DIRECTORY_SELECTION_INVALID: {
    title: '目录选择结果无效',
    cause: '选择器返回了空路径。',
    action: '重新选择；确认目录内含 db_storage/session/session.db。'
  },
  SOURCE_DIRECTORY_SELECTION_FAILED: {
    title: '目录选择失败',
    cause: '系统对话框调用异常。',
    action: '重试一次，或直接手动粘贴路径。'
  },
  SOURCE_LAYOUT_NOT_FOUND: {
    title: '这个目录里没有找到微信账号',
    cause: '所选目录及其下一级都没有 db_storage/session/session.db。',
    action: '选择 xwechat_files，或其中某个账号目录（wxid_ 开头）。'
  },
  SOURCE_LINK_OR_DIRECTORY_INVALID: {
    title: '目录路径中有一级不是普通文件夹',
    cause: '路径上某一级是文件，或在检查过程中被替换成了链接。',
    action: '在系统选择器里重新选择真实的微信数据文件夹。'
  },
  SOURCE_LINK_SKIPPED: {
    title: '账号目录是链接，已跳过',
    cause: '账号文件夹或其数据库是指向别处的链接（junction/符号链接/硬链接），不会顺着它扫描。',
    action: '直接选择该账号目录本身，WeFlow-Lite 会按它的真实位置连接。'
  },
  SOURCE_PATH_REDIRECTED: {
    title: '目录在检查过程中被重定向',
    cause: '解析出真实位置后，路径又指向了别处。',
    action: '确认没有程序在移动微信目录，然后重新选择。'
  },
  SOURCE_DIRECTORY_CHANGED: {
    title: '目录在检查过程中发生了变化',
    cause: '扫描期间文件夹被移动、替换或重建。',
    action: '等微信完成迁移或同步后重新选择。'
  },
  SOURCE_DIRECTORY_UNREADABLE: {
    title: '无法读取该目录',
    cause: '当前用户没有读取权限，或目录位于无法访问的位置。',
    action: '确认文件夹可以在资源管理器中正常打开，然后重新选择。'
  },
  SOURCE_PATH_INVALID: {
    title: '不支持这个目录位置',
    cause: '只支持本机磁盘上的绝对路径，不支持网络共享或设备路径。',
    action: '把微信数据放在本机磁盘后重新选择。'
  },
  SOURCE_ROOT_TOO_BROAD: {
    title: '不能选择整个磁盘',
    cause: '磁盘根目录范围过大，不会被当作微信数据目录扫描。',
    action: '选择 xwechat_files 或具体的账号目录。'
  },
  MOMENTS_ANTI_DELETE_API_NOT_EXPOSED: {
    title: '朋友圈防删除接口未暴露',
    cause: '当前构建没有暴露该只读状态接口。',
    action: '确认使用完整桌面构建，而不是裁剪包。'
  },
  IMAGE_MEDIA_API_NOT_EXPOSED: {
    title: '图片状态接口未暴露',
    cause: '当前构建没有暴露媒体状态接口。',
    action: '确认使用完整桌面构建。'
  },
  NATIVE_ASR_API_NOT_EXPOSED: {
    title: '原生 ASR 接口未暴露',
    cause: '当前构建没有暴露原生语音状态接口。',
    action: 'Windows x64 完整构建才包含该能力；其他平台使用本地转写。'
  },
  NOTIFICATION_PERMISSION_DENIED: {
    title: '系统通知权限已关闭',
    cause: '操作系统层面禁止了 WeFlow-Lite 的通知。',
    action: '在系统设置中允许 WeFlow-Lite 通知，或先关闭任务通知开关。'
  },
  NOTIFICATION_RUNTIME_NOT_DETECTED: {
    title: '通知运行时未检测到',
    cause: '当前平台没有可用的通知运行时。',
    action: '保持开关关闭即可，不影响其他功能。'
  },
  NOTIFICATION_TRAY_UNAVAILABLE: {
    title: '托盘不可用',
    cause: '系统托盘初始化失败或被策略禁用。',
    action: '通知仍会弹出；托盘可稍后重试。'
  },
  NOTIFICATION_SETTING_FAILED: {
    title: '通知设置保存失败',
    cause: '开关请求未得到确认。',
    action: '重试切换开关。'
  },
  TELEMETRY_CONSENT_SYNC_FAILED: {
    title: '遥测选择同步失败',
    cause: '本地选择已保存，远端同意状态暂未同步。',
    action: '无需操作；WeFlow-Lite 会稍后自动重试。'
  },
  TELEMETRY_OPERATION_FAILED: {
    title: '遥测服务未配置',
    cause: '当前没有配置遥测接收端（开发环境默认不配置），同意状态只保存在本地。',
    action: '无需操作；本地选择已生效，联网同步等部署遥测服务后自动恢复。'
  },
  MODEL_NOT_READY: {
    title: '本地语音模型未就绪',
    cause: '所选模型缺少文件或运行库尚未就绪。',
    action: '在「设置 → 媒体与语音」中检查模型目录与文件列表。'
  },
  LICENSE_ACTIVATION_FAILED: {
    title: '激活码验证失败',
    cause: '卡码被服务端拒绝或网络不可达。',
    action: '核对卡码与网络后重试。'
  },
  IMAGE_KEY_AUTO_FAILED: {
    title: '图片密钥自动恢复失败',
    cause: '微信未运行或未能从本机配置恢复密钥。',
    action: '确认微信已登录，或改用手工导入。'
  },
  IMAGE_KEY_MANUAL_FAILED: {
    title: '手工密钥验真失败',
    cause: 'XOR/AES 密钥与实际图片不匹配。',
    action: '核对密钥来源后重新输入。'
  },
  IMAGE_KEY_CLEAR_FAILED: {
    title: '清除图片密钥失败',
    cause: '清除请求未得到确认。',
    action: '重试一次。'
  },
  MOMENTS_ANTI_DELETE_OPERATION_FAILED: {
    title: '朋友圈防删除操作失败',
    cause: '安装/卸载请求被门禁拒绝或数据库未连接。',
    action: '先完成数据库连接，再切换开关。'
  }
}

const FALLBACK: Diagnosis = {
  title: '未收录的错误码',
  cause: '该错误码不在已知目录中，通常是新的内部状态。',
  action: '重新执行刚才的操作；仍失败时展开错误详情，将错误码反馈给开发。'
}

export function diagnose(code: string): Diagnosis {
  if (/^RUNTIME_PEER_[A-Z_]+$/.test(errorCodeFromMessage(code))) return {
    title: '无法验证连接组件',
    cause: '运行组件的签名配置缺失、无效，或与当前应用版本不匹配。',
    action: '请安装同一发行版本的完整 WeFlow-Lite 组件后重试。无需修改微信目录或密钥。'
  }
  return CATALOG[errorCodeFromMessage(code)] ?? FALLBACK
}

// Accepts either a bare code or a wrapped IPC rejection message and returns
// the trailing ALL_CAPS token when present.
export function errorCodeFromMessage(value: string): string {
  const match = /(?:^|Error:\s*)([A-Z][A-Z0-9_]{2,})\s*$/.exec(value.trim())
  return match ? match[1] : value
}

// UI error details must not echo an unknown IPC exception containing paths,
// plaintext material or credentials. Keep only bounded machine codes.
export function publicDiagnosticCode(value: string): string {
  const code = errorCodeFromMessage(value)
  return /^[A-Z][A-Z0-9_]{2,95}$/.test(code) ? code : 'ONBOARDING_OPERATION_FAILED'
}

export function isKnownErrorCode(code: string): boolean {
  return Object.hasOwn(CATALOG, errorCodeFromMessage(code))
}

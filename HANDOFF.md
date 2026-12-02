# 登录排查交接 · 2026-12-02

## v2 签名对齐更新

Python 与 Android 已补齐官方 10.32.0 的 v2 签名。官方原生签名的 48 字节附加数据已恢复，配置字段为 `signature_v2_suffix_b64`；有该字段时默认 v2，缺失或为空时保留官方 v1 兼容分支，非空但格式错误时明确报错。AES 参数和签名先于外层加密的顺序均与官方一致。

15 组官方原生离线样本位于 `protocol/signature-v2-vectors.json`，Python 完整 96 项测试通过。样本覆盖毫秒 nonce、JSON/表单/查询、中文和 emoji；Java 创建的含 NUL 字符串验证了原生签名会将 NUL 编为 `C0 80`，补充字符使用四字节 UTF-8。此前直接从 Frida JS 传入 NUL 的截断行为属于探针转换问题，未用于实现。

手机现有 `1.0.5` 在业务源码修改前已显示登录成功；该包确实使用 v1。这说明此前首次登录失败没有被确认是签名版本导致。本次 v2 对齐未发送真实短信，也未提交真实验证码，仍需真实登录验证服务端行为。

Android 新源码版本为 `1.0.8-v2`（versionCode 9）。原签名材料已从用户提供的 `AndroidSigning-20261202.zip` 导入，`GOODGIFTS_SIGNING_DIR` 已指向导入的 `android-signing` 目录。重新生成的正式包与手机现有 `1.0.5`（versionCode 6）包名、签名证书一致，APK v3 校验通过，具备覆盖升级条件。此前使用临时签名的正式包已替换，不兼容的测试包及旧 `1.0.0` 包已从 `dist/` 删除；本次未在手机执行安装或卸载。

以下为此前登录故障调查记录。

当前排查版为 `1.0.7-rc.1`，Android `versionCode=8`。代码包含登录步骤提示和重试修复。用户报告的首次提交失败仍未定位，也未通过真实账号登录验收。

[下载排查版 APK](https://github.com/pppyl/python-coffee-juan/releases/tag/v1.0.7-rc.1)

## 已确认的现象

- 错误原文为 `CRM_ADAPTER:Wrong captcha.`。
- 用户确认填写的是在工具中获取的最新短信验证码。
- 用户确认收到短信后第一次点击「添加账号」就报错。
- 本轮没有发送真实短信或提交账号验证码，未获得本次失败的请求和响应记录。

## 已完成的对照

工具请求身份及协议基线仍为官方 App `10.32.0`。本轮另外下载了官方 `10.33.0`，用于静态对照。官方官网 `/apps/` 指定的安卓下载渠道为 [360 应用商店](https://m.app.so.com/detail/index?pname=com.starbucks.cn&id=1803619)。

| 项目 | 观察结果 |
|---|---|
| 官方 10.32.0 APK SHA-256 | `8eb9dc6c75962091ffad14befa493a1a03bb5bd3a345d1866d2245bdd3b09df3` |
| 官方 10.33.0 版本号 | `8896` |
| 官方 10.33.0 APK SHA-256 | `0e2d2bc66492a3ef8b8f7147766a42dbcb9d3006095ee3336edf89450bdaa31e` |
| 两个官方 APK 的签名证书 SHA-256 | `95023fa79f768a2b470ac5bf30877c0f6c4c0f757a5ed90f5af0d2c28674c697` |
| 发码接口 | 两个版本均可见 `/app-bff-api/sms/send`，另有 `/app-bff-api/default/login/sms/send` 分支 |
| 验证码登录接口 | 两个版本均可见 `/app-bff-api/login`，采用表单提交 |
| 登录包装 | 两个版本的可见 Repository 均将 LoginEntity 经 Gson 序列化后调用登录加密方法 `h` |
| 当前 `fp.min.js` SHA-256 | `2ce242e8ef85e98812b54bcf40298eecbdaa10990d636e22c75daa39e9cecaae`，与工具固定脚本一致 |

10.32.0 的调用位置为 `pu.w.I`、`e30.b.f` 和 `d30.b.q`。10.33.0 的对应位置为 `nu.w.I`、`b30.b.f` 和 `a30.b.q`。发码服务对应 `pu.x` 与 `nu.x`。

`LoginEntity` 和 `LibraSmsRequest` 的受保护类定义未能直接恢复。上述观察仅覆盖可见的接口和包装代码，完整请求字段、运行时输入及服务端校验规则仍需核对。不要把静态对照结果当作首次提交故障的根因结论，也不要仅因新版 App 已发布就直接替换协议版本常量。

## 已修复的本地问题

旧版在验证码已经通过后，如果换令牌或读取资料失败，用户重试会再次提交已消费的验证码。合成响应可复现第二次得到 `Wrong captcha` 的路径。

Python 和 Android 客户端现在在内存中保留已经取得的授权码或待确认令牌，重试从未完成的阶段继续。重新发码、退出及明确认证拒绝时清理进度。账号资料确认完成后才将账号标记为已登录。错误提示增加实际失败步骤。

这一问题解释下游失败后的重试报错，无法解释用户报告的第一次点击失败。

本轮验证结果为 89 项 Python 离线测试通过，Android 正式源码和原生测试源码编译通过，排查版 APK 的 v3 签名验证通过。原生测试本轮未在手机上运行。

主要代码位于 `starbucks_client.py`、`android/src/cn/goodgifts/local/StarbucksClient.java` 和 `MainActivity.java`。回归覆盖位于 `tests/test_starbucks_client.py` 与 `android/testsrc/cn/goodgifts/local/SelfTestInstrumentation.java`。

## 下一步

1. 覆盖安装 `1.0.7-rc.1`，在工具中获取一次新验证码，记录首次失败时完整的带步骤错误提示。
2. 如果提示「提交短信验证码失败」，在同一账号的一次有效会话内对照官方 App 成功请求与工具请求，核对手机号、短信场景、验证码字段、会话 Cookie、设备凭据及实际发送的请求体。
3. 如果提示「换取登录令牌失败」，核对授权码、交换参数、单次使用和时效要求，保留前一步验证码是否已通过的证据。
4. 取得实际差异后修复，先做离线等价和回归，再做一次真实登录验收。当前缺少这一步的运行时证据。

## 新电脑准备

先克隆和安装依赖，即可使用仓库中的协议配置运行完整离线测试。Android 构建另需准备下方列出的机器私有文件。

```powershell
git clone https://github.com/pppyl/python-coffee-juan.git
cd python-coffee-juan
python -m pip install -r requirements.txt
python -m unittest discover -s tests
node --check static/app.js
```

`protocol/client.private.json` 已提交到仓库，仅包含客户端通用加密和签名参数。程序默认优先读取该文件，`STARBUCKS_CLIENT_CONFIG` 可覆盖其位置。机器私有构建目录在 Windows 默认为 `%LOCALAPPDATA%\GoodGifts\private\starbucks-local\`，也可用 `GOODGIFTS_PRIVATE_DIR` 指定。

Android 构建需要准备以下文件。

- `shumei/fp.min.js`，固定哈希的 JS 构建输入，可用 `GOODGIFTS_SHUMEI_JS` 指定路径。
- `android-signing/release.jks` 和 `android-signing/password`，APK 签名文件。覆盖升级已有安装需要保留同一签名。

签名文件已提供 [普通 ZIP 迁移包](https://github.com/pppyl/python-coffee-juan/releases/download/v1.0.7-rc.1/AndroidSigning-20261202.zip)。解压后得到 `android-signing/`，其中同时包含 `release.jks` 和 `password`。将该目录放到上述机器构建目录下，或将 `GOODGIFTS_SIGNING_DIR` 指向该目录，即可沿用现有签名构建。

签名证书 SHA-256 为 `dcce9c6841b29181990a3312077be3a3c146bf07359401f187c201f2bb8cc99c`，密钥别名为 `goodgifts`，与已发布工具 APK 一致。ZIP 的 SHA-256 为 `a0de877f9bbbcc1a63fdb4d62ab6b231dfd8f1ff7ed36f54c175029c042139d7`。

这些文件受 `.gitignore` 排除，Git 克隆不会带走它们。本机已有的分析材料位于项目 `evidence/` 下，也需按需单独迁移。`evidence/login-2026-12-02/` 包含本轮 `findings.json` 与 REA 导出的 `rea-comparison.json`，两个官方 APK 分别位于 `evidence/apks-10.32.0/` 与 `evidence/apks-2026-12-02/`。

Android 构建需要 JDK 21、Android SDK Platform 35 和 Build Tools 35.0.0。新电脑按实际位置配置 `GOODGIFTS_JDK`、`GOODGIFTS_SDK`，然后执行以下命令。具体构建方式见 `android/README.md`。

```powershell
python -m unittest discover -s tests
python android/build.py
```

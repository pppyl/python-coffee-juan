# 星巴克好礼券本地服务

## Android 1.0.9 离线券包

1.0.9 可直接覆盖安装同签名的 1.0.8-v2，支持 Android 10 及以上。旧版在线读取的券码只保存在内存中，请在升级前把需要的券导出为 TXT，或复制到文本文件。升级后可在「我的券包 → 导入券码」选择该文件，也可粘贴券码，每行一个。新版只使用本机导入的券码，短信登录与在线取券入口已移除。[下载 1.0.9 离线覆盖安装包](https://github.com/pppyl/python-coffee-juan/releases/tag/v1.0.9-offline)

每张券都可以直接复制、保存 TXT 或保存二维码图片。批量导出时先按账号或面额筛选，勾选目标券，再使用底部按钮。TXT 保存在「下载/好礼随行」，PNG 保存在「图片/好礼随行」。

此 APK 的构建入口为 `python android/offline/build.py`。用 `GOODGIFTS_SDK` 指定 Android SDK 35，用 `GOODGIFTS_JDK` 指定 JDK 21。默认复用本机原发布签名，也可通过 `GOODGIFTS_SIGNING_DIR` 指定原签名目录。

## 历史版本与本地服务

当前签名对齐、登录排查进度及新电脑准备见 [HANDOFF.md](HANDOFF.md)。Python 与 Android 已补齐官方 10.32.0 的 v2 请求签名，15 组官方原生离线签名逐字节一致；此前 `CRM_ADAPTER:Wrong captcha.` 的原因尚未确认，签名对齐不代表已验证该故障的根因。

[下载 Android 1.0.8-v2 签名对齐版](https://github.com/pppyl/python-coffee-juan/releases/tag/v1.0.8-v2)。正式 APK 使用原发布签名，可覆盖同签名的旧版本；无需卸载现有应用。

安卓安装包支持 Android 10+。手机直接请求官方接口，多账号登录加密保存在本机，不依赖本电脑服务。手机端每张券分别保存为带券名的 PNG 到系统相册，不生成 ZIP；界面已移除大图和宣传区。详见 `android/README.md`。安装包和私有构建材料不包含在源码提交中。

Flask + Waitress，访问 `http://127.0.0.1:5700/`。支持多个星巴克中国账号分别短信登录、一键读取全部账号好礼券，并按账号展示真实二维码。运行时直接发送 HTTP 请求，无需连接手机、ADB 或手机代理。

登录流程包含发送短信、验证码校验、授权码换取 token 和受保护的账号资料确认，再分页读取优惠券。项目测试只使用合成手机号、验证码和不可核销的测试券码；提交包不包含真实账号的联调记录。

## 启动

```powershell
python -m pip install -r requirements.txt
python app.py
```

Windows 可先用 `python -m venv .venv` 创建独立环境，再用 `.venv\Scripts\python.exe -m pip install -r requirements.txt` 安装依赖。之后双击 `start-local.cmd` 在后台启动并打开网页，双击 `stop-local.cmd` 停止；详细说明见 `LOCAL-SETUP.txt`。

仓库已提供 `protocol/client.private.json`，包含客户端通用的传输加密、登录加密和请求签名参数。程序默认优先读取该文件，也可通过 `STARBUCKS_CLIENT_CONFIG` 指定其他配置。仓库配置缺失时，回退读取操作系统本地数据目录 `GoodGifts/private/starbucks-local/protocol/client.private.json`。配置结构参考 `protocol/client.example.json`。账号登录令牌由登录流程取得，安装标识自动保存到被忽略的 `runtime/installation-id`。

手机页面从「账号」添加账号，在「券包」点「刷新全部」获取好礼券。可在单张券下直接复制文本或保存图片，也可以使用底部「批量导出」按账号、面额复制、下载 TXT 或保存图片。文本包含券名、脱敏账号和原始券码。网页版多图下载为 ZIP，Android 客户端把图片逐张保存到相册。服务重启或浏览器会话过期后需重新登录。

短信验证码的本地 60 秒重发间隔按手机号计算。换用另一个号码时可以立即获取验证码，切回原号码时显示该号码剩余的等待时间。

## 实现

- `starbucks_client.py`：短信、验证码校验、token 交换、账号确认和好礼券分页请求。
- `app_crypto.py`、`app_identity.py`：客户端请求签名、加解密和请求模型。配置包含有效 `signature_v2_suffix_b64` 时默认使用 v2：毫秒时间戳 nonce、原生编码的签名串追加 48 字节配置数据，再进行 SHA256/RSA PKCS#1 v1.5 签名。缺少该字段的旧配置继续使用 v1；字段损坏会明确报错。
- `coupon_protocol.py`：读取 `couponEntity` 和 `couponStyle.qrcode.content`；二维码使用官方原始券码，不使用券 ID 或券面图片代替。
- `app.py`：浏览器独立会话、CSRF、短信冷却和登录限频、券码缓存与 PNG 接口。仅监听本机回环地址。
- `templates/`、`static/`：登录与好礼券页面。

当前官方 App 协议与运行时分析基线统一为 Android 10.32.0（versionCode 8838）；请求身份版本、加密签名版本和真机对照不得混用其他版本。基线 APK 摘要与签名证书记录在 `protocol/official-app-baseline.json`，离线测试会校验源码版本与该记录一致。

`protocol/signature-v2-vectors.json` 保存从官方 App 原生签名器取得的 15 组不可用于真实登录的合成样本，覆盖 JSON、表单、查询参数、中文、emoji、Java 字符串中的 NUL 和 Unicode 分隔符。Python 和 Android 的纯 Java 签名器均可离线验证，不依赖手机或 Frida。请求 AES 加密及先签名再传输加密的顺序保持原协议。

Android 包通过 10.32.0 页面实际加载的 `fp.min.js` 生成 `Sm-Token`，在用户触发登录流程后启动隔离 WebView。脚本哈希、公开初始化参数和最小同源页面的 HTTP 200 控制组记录在 `protocol/shumei-js-baseline.json`。设备画像接口和真机动态出值已验证，完整短信登录与令牌交换仍需实测。

账号 token 与券码保存在服务内存，浏览器 Cookie 只保存随机会话标识；退出登录会清除该会话的券码。二维码图片接口要求同一登录会话，并使用 5 分钟的本地缓存窗口；窗口结束后可重新获取好礼券。这一缓存窗口不代表官方券码有效期。上游接口变化或官方要求额外验证时，服务会显示错误，不会伪造登录状态或券码。

## HTTP 接口

| 方法 | 路径 | 作用 |
|---|---|---|
| GET | `/health` | 本地服务健康状态 |
| GET | `/api/status` | 协议就绪状态、登录状态、CSRF token |
| POST | `/api/auth/sms` | 发送短信，JSON `phone` |
| POST | `/api/auth/login` | 验证登录，JSON `phone`、`code` |
| POST | `/api/auth/logout` | 退出全部账号 |
| POST | `/api/accounts/{id}/logout` | 单独退出一个账号 |
| GET | `/api/accounts/coupons` | 并发获取全部账号，返回每个账号的成功/失败与券列表 |
| POST | `/api/exports/copy` | 按分类返回券名、脱敏账号、二维码原文 |
| POST | `/api/exports/download` | 按分类下载带券名的 PNG，多个券为 ZIP |
| GET | `/api/coupons?account_id={id}` | 获取指定账号好礼券（省略时为最近添加的账号） |
| GET | `/api/coupons/{id}/qr.png` | 将官方券码编码为 PNG |

调用 POST 接口前读取 `/api/status`，保留 Cookie，并附上 `X-CSRFToken`。券列表 JSON 中只给出受会话保护的 `qr_url`；仅主动调用复制接口时返回所选券的原始二维码内容。

## 验证与开发材料

```powershell
python -m unittest discover -s tests -v
node --check static/app.js
```

离线测试覆盖独立 Java 加密向量、DTO/业务成功条件、登录交换与身份确认、完整分页、券码解析、会话隔离和错误行为；不会发送短信。加密向量测试默认使用仓库提供的客户端协议配置。

`tools/` 为开发期分析工具，不参与在线请求。设备序列号和调试地址必须显式传入，源码不绑定个人设备。调试取证、日志、截图和运行资料不包含在源码提交中。`h5_crypto.py` 和 `http_provider.py` 是早期分析/通用适配器；默认运行使用 `StarbucksAppHttpProvider`。仅在显式配置 `STARBUCKS_PROTOCOL_FILE` 时才使用通用适配器，`protocol.example.json` 本身不是完整可用的配置。

导出请求 JSON 包含 category（8/10/15/20/30/all）与 account_ids（当前浏览器账号 ID 列表）；单张导出额外指定 coupon_id 且只选择一个账号。导出要求已获取且缓存未过期，不会自动重发短信。

多账号、部分失败隔离、相同券 ID 跨账号隔离、分类复制/下载由离线测试和隔离的合成数据页面验证；没有为新增账号自动发送真实短信。

## 源码提交

提交内容包括应用源码、模板、静态资源、测试、客户端通用协议配置、配置示例和文档。`protocol/client.private.json` 以明确的忽略规则例外纳入版本管理。真实手机号、验证码、券码、账号 token、设备编号、截图、日志、APK 和 APK 签名材料仍由 `.gitignore` 排除。

私有文件默认保存到项目外的操作系统本地数据目录 `GoodGifts/private/starbucks-local/`，也可通过 `GOODGIFTS_PRIVATE_DIR` 指定。移动源码项目不会同时移动私有文件。


# 星巴克工具 Android

构建后安装包输出到 `../dist/`。支持 Android 10 及以上版本，安装包不包含在源码提交中。

当前完整版为 1.0.10（versionCode 11），构建入口为 `python android/build.py`。包含账号登录、账号管理、券码管理和单张、批量导出。包名为 `cn.goodgifts.local`，沿用原发布签名，可覆盖 1.0.8-v2 和已经撤下的 1.0.9-offline；启动时继续读取原来的加密账号文件。发布前核对 APK 内的页面、登录与取券类、签名证书及版本号，并回下载检查附件哈希。

手机直接使用原生 HTTPS 客户端请求星巴克接口；界面、协议加密签名、登录、多账号会话、券码与图片处理全部在手机内运行。不连接电脑、不使用 Flask 或手机代理，也不需要安装官方客户端作为中转。

`1.0.8-v2` 已对齐官方 10.32.0 的 v2 请求签名：使用毫秒时间戳，将签名串按已验证的原生字符串编码后追加 48 字节配置后缀，再以原有 RSA 密钥执行 SHA256withRSA。传输 AES 与登录表单加密保持原协议。配置中的 `signature_v2_suffix_b64` 有效时默认使用 v2；旧配置缺少或留空此项时保留 v1。格式错误或后缀长度错误会报告配置错误。

登录风控凭据由隐藏 WebView 运行 10.32.0 固定哈希的 `fp.min.js` 动态生成；不会把某次 `Sm-Token` 写入源码或持久配置。运行时只允许访问 `https://bff.starbucks.com.cn/deviceprofile/v4`，并只接受服务端下发的 89 字符 `B` 型 boxId。脚本身份与配置记录在 `protocol/shumei-js-baseline.json`。

## 功能

- 多个账号分别通过短信验证码登录；逐账号获取、退出，或一键获取全部账号。
- 换手机号可以立即获取验证码，每个号码分别计算 60 秒重发间隔。
- 批量获取中，一个账号失败不影响其他账号；券按账号分组，避免串号。
- 在「券码管理」中，每张券都可以直接复制文本或保存图片。底部「批量导出」默认包含全部可导出的券，可按账号与面额缩小范围。
- 复制和 TXT 文件包含券名、脱敏账号与二维码扫描原文。TXT 文件保存到手机的 `Download/好礼随行`。
- 保存时每张券单独生成一张带券名的 PNG，写入系统相册 `Pictures/好礼随行`，不会生成压缩包。图片还包含脱敏账号，便于区分同名券。
- 去掉大幅背景和宣传区，直接展示账号和操作按钮。
- 账号 token 使用 Android Keystore 的 AES-GCM 加密保存在应用私有目录，关闭后仍可保留账号；不保存短信验证码。重启后券列表需重新获取；官方 token 失效后重新登录对应账号。

只有联网权限，不申请短信读取、相册读取、相机或定位权限。Android 10 起，应用可以通过 MediaStore 写入自己创建的相册图片，无需广泛存储权限。

## 验证范围

构建流程包含 Java 编译、DEX 打包、v3 签名校验。正式包排除测试入口与测试券码。Python 网页版本的离线测试涵盖 HTTP 登录合约、多账号隔离、分类复制、图片导出，并可用独立识别器验证导出二维码的原文。

`python android/verify_signatures.py --jdk <JDK目录>` 可在桌面直接执行 Android 的纯 Java 签名器，逐一比对 `protocol/signature-v2-vectors.json` 中的 15 组官方原生样本、旧 v1 独立向量，以及时间戳、配置回退、Unicode 与 NUL 编码边界；不连接手机、不发送短信。测试版 APK 也包含这 15 组样本，正式包不包含测试样本。

真机登录、剪贴板和相册写入仍需验证。Android 原生测试代码位于 `testsrc/`，仅包含合成数据，不包含在正式安装包中；可使用 `--test` 构建和执行。

## 构建

2026-11-15，手动删除了本地构建输出目录 `dist/` 及其中的 APK。运行下面的构建命令会重新创建该目录并生成 APK。删除本地目录不会卸载手机上的应用。

```powershell
python android/build.py
```

构建需要 JDK 21、Android SDK Platform 35 和 Build Tools 35.0.0。通过 `GOODGIFTS_SDK`、`GOODGIFTS_JDK`（或 `JAVA_HOME`）指定路径，也可在项目外的私有目录中保存 `build-tools.json`，键为 `sdk`、`jdk`。源码不包含个人机器的工具路径。

数美脚本属于私有构建输入，不随源码提交。默认从项目外的 `GoodGifts/private/starbucks-local/shumei/fp.min.js` 读取，也可用 `GOODGIFTS_SHUMEI_JS` 指定；构建会严格校验字节数和 SHA-256，避免静默混用其他版本。

Windows 的 aapt2 不支持部分中文路径，因此构建中间文件放在用户临时目录下的 `goodgifts-android-*`，最终 APK 输出到本项目 `dist/`。客户端协议参数默认读取仓库中的 `protocol/client.private.json`，也可通过 `STARBUCKS_CLIENT_CONFIG` 指定文件。构建时将 RSA 编码转换为 PKCS8 后打包。

APK 签名文件默认保存在项目外的 `GoodGifts/private/starbucks-local/android-signing/`，也可通过 `GOODGIFTS_SIGNING_DIR` 指定。跨电脑构建可下载 [普通 ZIP 签名迁移包](https://github.com/pppyl/python-coffee-juan/releases/download/v1.0.7-rc.1/AndroidSigning-20261202.zip)，解压后保留 `android-signing/` 下的 `release.jks` 和 `password` 两个文件。该签名与已发布的工具 APK 一致，密钥别名为 `goodgifts`。

覆盖升级已有安装必须使用与旧包相同的签名密钥。新电脑未迁移旧密钥时，使用独立目录生成的本地签名包不能覆盖旧包；应先保留现有安装与账号数据，并迁移旧签名材料后重新构建。

二维码库使用 Project Nayuki 的 MIT 实现，源码与许可证头位于 `vendor/`，上游提交和文件摘要记录在 `vendor/source.json`；安装包保留许可证。

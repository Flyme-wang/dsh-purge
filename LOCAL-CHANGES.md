# 本地备份 / 本地改动说明（LOCAL-CHANGES）

这个仓库是 **dsh-purge 的个人备份 + 本地修复分支**，不是官方上游。
目的：把当前机器上实际在跑的版本原样存住，并修掉一个会阻断功能的本机 bug，方便以后直接从本仓库安装/更新。

## 1. 来源

| 项 | 值 |
|---|---|
| 包名 | `dsh-purge` |
| 上游仓库 | https://github.com/evan545295555-hash/Evans-repo |
| 备份基线版本 | `1.1.72` |
| 本仓库版本 | **`1.1.73`**（仅补丁号 +1，表示带本地修复） |
| 许可证 | MIT（见 `LICENSE`，著作权归原作者；本仓库仅做备份与修复） |
| 备份时间 | 2026-11-28 |
| 备份来源路径 | `C:\Users\wmw\.dsh\plugins\dsh-purge`（即 DSH 桌面版实际加载的那份） |

作者信息（`package.json` 内保留原样）：`author` = 宸撮噷鍟婂晩，`contributors` = 小杨 (original dsh-purge)。

## 2. 相对 1.1.72 的差异

### 2.1 修复：`lib/extract-asar.js` 的 `hostFs` 缺少 fd 类方法（功能性 bug）

**症状**：在 DSH 0.2.2-rc.5 上，purge 的 shim 注入功能完全失效。
`core.js` 的 `isTextShim()` 用 `fs.openSync + fs.readSync + fs.closeSync` 判断"这是不是文本启动器"，但 `hostFs` 白名单里没有 `readSync` / `closeSync` → 每次调用抛异常 → 一律返回 `binary` → `patchShim()` 全部 `skipped_binary`。

面板状态行会显示成（看起来像文件缺失，其实是误判）：

```
shim: dsh.cmd=binary  dsh.ps1=missing  dsh=missing
```

**修复**（附加式，不改任何既有分支逻辑；`route()` 是按"路径"分发的，fd 进去没法路由，所以直连 `node:fs`）：

```js
for (const method of HOST_SYNC) hostFs[method] = route(method, false);
// [verify-local fix] fd-based readers must NOT go through route(): its first argument is an fd,
// not a path, so asarShadowsPath() cannot route it. Bind them straight to node:fs — an fd works
// for both node:fs and original-fs descriptors. Without this, core.js isTextShim() (openSync +
// readSync + closeSync) throws, every text shim is reported "binary", and patchShim() can never
// inject the DSH_HOME block.
for (const method of ["readSync", "closeSync", "fsyncSync", "ftruncateSync"]) {
  hostFs[method] = nodeFs[method].bind(nodeFs);
}
```

**验证**：`shimFileStatus()` 对文本 shim 返回 `original` / `patched`，对 `.txt` 仍返回 `binary`（不误伤二进制判定）；随后 `patchShim()` 能正常注入 `dsh` / `dsh.ps1`，并生成 `*.dshpurge.bak`。

### 2.2 打包/仓库元数据

- `version`：`1.1.72` → `1.1.73`
- `repository` / `homepage` / `bugs`：指向本仓库 `Flyme-wang/dsh-purge`
- `dsh.install.tarball` / `.zip` / `.git`：指向本仓库的 `v1.1.73` 发布产物，`preferred` 仍为 `tarball`
- 删除 `.github/workflows/`：那是上游仓库的 CI（e2e / windows-smoke），在本仓库会因缺少 secrets 而必然红叉，且与本机使用无关

除上述之外，`lib/` `bin/` `docs/` `presets/` `skills/` `scripts/` `client.js` `cordis.patch.yml` 均为 1.1.72 原样。

## 3. 安装（DSH 插件）

把 DSH profile 的依赖指向本仓库，任选一种：

**A. tarball（推荐，等同上游 `preferred`）**

```
https://github.com/Flyme-wang/dsh-purge/releases/download/v1.1.73/dsh-purge-1.1.73.tgz
```

**B. git**

```
git+https://github.com/Flyme-wang/dsh-purge.git
```

**C. 本地路径（不依赖网络，最适合本机备份）**

```
file:C:/Users/wmw/.dsh/plugins/dsh-purge
```

以现有桌面 profile 为例（`C:\Users\wmw\.dsh\profiles\desktop\package.json`），把 `dsh-purge` 的依赖值换成上面任一形式，然后重装依赖：

```powershell
cd C:\Users\wmw\.dsh\profiles\desktop
pnpm install
```

装完在 DSH 里确认插件加载：`purge_status` 能返回状态即成功。

## 4. 更新策略（重要）

本仓库是**备份**，不要指望它自动跟上游。升级上游时的正确姿势：

1. 拉上游新版（`1.1.74+`）覆盖 `lib/` 等目录；
2. **重新打上 §2.1 的三行修复**（上游若已自行修复 `hostFs`，则跳过并删掉本地补丁）；
3. `version` 用上游版本 + 本地后缀区分，例如 `1.1.74`（或 `1.1.74-flyme.1` 这类预发布号）；
4. 重新 `git tag` + 发 release（tarball 名称要与 `package.json` 的 URL 对应）。

判断上游是否已修复：在插件目录执行

```powershell
node -e "import('file:///C:/Users/wmw/.dsh/plugins/dsh-purge/lib/core.js').then(async m=>{const {shimFileStatus}=m;console.log(shimFileStatus('C:/Users/wmw/AppData/Roaming/npm/dsh.ps1'))})"
```

返回 `patched` / `original` = 正常；返回 `binary` = 仍是坏的旧逻辑。

## 5. 与机器上其它东西的关系

- 本备份**不包含** `app.asar` 解包、桌面安装目录改动、ASAR 改名等操作痕迹——那些属于 DSH 宿主的部署状态，不属于插件。
- 本备份**不包含**任何凭据、会话数据、靶标数据（`C:\Users\wmw\.dsh\dsh-purge\` 里的 state 文件、`redteam/` 数据均未纳入）。
- 备份的是"插件代码"，不含运行时产生的 `*.dshpurge.bak` 与 `extract-asar.js.verify-backup`。

## 6. 仓库与同步方式

| 项 | 值 |
|---|---|
| 仓库 | https://github.com/Flyme-wang/dsh-purge （**private**，2026-11-28 切换） |
| 默认分支 | `main` |
| 首个内容提交 | `2b47bbb` |
| 发布 | https://github.com/Flyme-wang/dsh-purge/releases/tag/v1.1.73 |
| tarball 资产 | https://github.com/Flyme-wang/dsh-purge/releases/download/v1.1.73/dsh-purge-1.1.73.tgz （1 507 184 B） |
| git URL | `git+https://github.com/Flyme-wang/dsh-purge.git` |
| zip | https://github.com/Flyme-wang/dsh-purge/archive/refs/tags/v1.1.73.zip |

### 6.1 本机的特殊约束：`git push` 到 github.com 会被 reset

实测（2026-11-28，本机）：

| 通道 | 结果 |
|---|---|
| `api.github.com` | ✅ 通 |
| `uploads.github.com`（发版传资产） | ✅ 通 |
| `raw.githubusercontent.com` / `codeload.github.com` | ✅ 通 |
| `github.com` 的 git smart-http（`git push` / `git clone`） | ❌ `Recv failure: Connection was reset` |

所以本仓库**不能**用 `git push` 同步，内容是用 REST API 的 Git Data 接口推上去的：

```powershell
# 取本机已存的 github 凭据（GCM），只注入子进程环境，不落盘
$req = "protocol=https`nhost=github.com`n`n"
$tok = ((($req | & git credential fill 2>&1) | Select-String '^password=').Line -replace '^password=','').Trim()
$env:GH_TOKEN_API = $tok
try {
  node tools\push-via-api.mjs 'Flyme-wang/dsh-purge' 'E:\harness\dsh-purge' 'main' "说明"
} finally { Remove-Item Env:\GH_TOKEN_API -ErrorAction SilentlyContinue }
```

脚本行为：逐文件建 blob → 建 tree → 以远端当前 HEAD 为父建 commit → 移动 `refs/heads/main`。`tools/` 不在 `package.files` 里，不会被打进 npm tarball。

发新版时的完整流程：

1. 改代码 / 改 `version` / 改 `dsh.install.*` 里的版本号；
2. `npm pack` 出 `dsh-purge-<version>.tgz`；
3. `POST /repos/Flyme-wang/dsh-purge/releases`（`tag_name: v<version>`）；
4. `POST <upload_url>?name=dsh-purge-<version>.tgz` 上传资产；
5. `node tools\push-via-api.mjs ...` 推代码。

（`gh` CLI 本机未安装；需要时可直接用 curl/Invoke-RestMethod + 上面那份凭据。）

### 6.2 安装方式在本机的可用性（仓库已转 **private**）

私有状态下，release 资产 / archive / git 都**不再匿名可访问**，一律要带 `Authorization: token <PAT>`。

| 方式 | 本机可用 | 说明 |
|---|---|---|
| `file:C:/Users/wmw/.dsh/plugins/dsh-purge` | ✅ | 完全离线，最稳；不依赖仓库可见性 |
| release 资产，走 `api.github.com` 资产接口 + token | ✅ 实测 1 508 931 B | `Invoke-WebRequest $asset.url -Headers @{Authorization; Accept='application/octet-stream'}` |
| 源码包，走 `api.github.com/repos/.../tarball/<tag>` + token | ✅ 实测 1 536 575 B / 138 条目 | 同上，再 `tar -xzf` |
| `github.com/releases/download/...` 直连 | ❌ | 私有库匿名 404；本机 `curl` 到 `github.com:443` 也时常连不上 |
| 直接把私有 URL 交给 pnpm（`pnpm add https://…/x.tgz`） | ❌ | pnpm 不会带 `Authorization`，私有资产返回 404 |
| `git+https://...` | ❌ | 私有库要凭据，且本机 `github.com` smart-http 被 reset（`Recv failure: Connection was reset`） |

结论：**本机用 `file:`，或"走 api.github.com 带 token 下载、再 `file:` 安装"**；`github.com` 直连、裸 URL、`git+https` 都不通。
仓库转公开后，`package.json` 里 `dsh.install.tarball` 才恢复匿名可下。


# 微信公众号归档 · WeChat Official Account Archive

[中文](README.zh-CN.md) · [English](#english) · [安装](#安装) · [用法](#使用) · [问答](#常见问题与限制) · [隐私](#隐私账号与网络)

## 中文说明

把微信公众号文章保存为 **Markdown 笔记**，保留原文链接，图片可下载到笔记库。

**Windows 和 macOS 共用同一安装包**，支持 Obsidian 桌面版 1.8.0 及以上版本。

**[下载 0.9.0 ZIP](https://github.com/dtta520-cpu/obsidian-wechat-history/releases/download/0.9.0/wechat-history-archive-0.9.0.zip)** · [社区安装](https://community.obsidian.md/plugins/wechat-history-archive) · [升级须知](#升级与多设备同步) · [发布说明](https://github.com/dtta520-cpu/obsidian-wechat-history/releases/tag/0.9.0)

### 快速开始

[安装并启用插件](#安装)后，点击左侧归档图标，或在命令面板搜索 **打开归档面板**。

保存公开文章或合集通常无需登录。获取公众号历史目录和检查新增时，请先登录电脑微信。

| 任务 | 面板操作 |
| --- | --- |
| [保存单篇](#只保存一篇文章) | 粘贴文章链接 → **保存单篇文章** → **打开刚保存文章** |
| [批量导入](#批量导入链接) | **批量导入链接** → 粘贴文本或选择文件 → **离线解析** → 核对并确认 |
| [历史文章](#保存一个公众号的历史文章) | 粘贴该号任一文章链接 → **获取文章目录** → 勾选 → **保存所选文章** |
| [微信合集](#只保存某个合集的文章) | 粘贴合集链接 → **获取文章目录** → 勾选并确认 |
| [检查新增](#切换任务和检查新增) | **本地任务** → 选择已读到末页的历史目录 → **检查新增** → **只看新增** |
| [检查归档](#检查归档与补图) | **检查归档** → 筛选 **完整性异常** → 核对重复笔记和缺失图片 |

获取目录和检查新增只更新列表。要保存正文，请勾选文章，[预览本批清单](#分批保存示例)后再确认。

### 0.9.0 有哪些改进

- **跨设备写入保护**　检测到本地任务记录已变化时停止写入。等同步完成后，点击 **重新载入任务**，再核对勾选。
- **减少重复请求**　批量导入会在确认后再次检查本批笔记。已归档的文章会跳过，下一批仍由你确认。
- **继续导入**　大型链接列表单独存放，按顺序分批导入时只更新进度。重启后点击 **继续上次导入** 核对剩余链接。
- **追加文章**　单篇归档已有 5,000 篇时，优先保存增量记录。点击 **更新索引** 可刷新 Markdown 索引。
- **图片检查**　日常用 **检查归档** 复用未变化图片的检查结果。恢复备份后可用 **完整检查** 重新核对图片文件头。

[查看离线性能测试](#离线性能测试) · [全部更新记录](https://github.com/dtta520-cpu/obsidian-wechat-history/blob/HEAD/CHANGELOG.md)

### 使用条件

- **平台**　支持 Windows 和 macOS 桌面版，暂不支持 Linux 和移动端。插件在 Obsidian 内运行，无需安装 Python、Node.js 或 Docker，也不依赖 AI 服务、微信读书或 wechatDownload。
- **历史目录**　需要本人登录的电脑微信和可读取的微信网页缓存。此前已在 Windows 微信 4.1.6.14 和 Mac 微信 4.2.1 上验证过历史分页。微信版本、权限和缓存格式会影响连接，详见 [Mac 使用说明](MACOS.md)。
- **联网范围**　获取目录、保存新文章、下载图片和补图需要联网。已下载的笔记及本地图片可离线阅读。

> “历史目录已遍历”表示微信接口返回了明确的末页。已删除、受限、付费或未列入目录的文章可能无法获取。

### 安装

#### 社区安装

在 Obsidian 的 **设置 → 第三方插件** 中搜索 **WeChat Official Account Archive**，安装并启用。也可以从 [社区插件页面](https://community.obsidian.md/plugins/wechat-history-archive) 点击 **Add to Obsidian**。社区目录显示新版的时间可能晚于 GitHub。

#### 首次手动安装

1. 下载 [wechat-history-archive-0.9.0.zip](https://github.com/dtta520-cpu/obsidian-wechat-history/releases/download/0.9.0/wechat-history-archive-0.9.0.zip)。GitHub 自动生成的 “Source code” 压缩包需要自行构建。
2. 将 ZIP 中的 `wechat-history-archive` 文件夹放到笔记库的 `.obsidian/plugins/` 下。使用自定义配置目录时，请将 `.obsidian` 换成对应目录。
3. 确认文件路径为 `.obsidian/plugins/wechat-history-archive/main.js`，同一层还有 `manifest.json` 和 `styles.css`。重新打开 Obsidian，启用插件。

#### 升级与多设备同步

1. **先备份**　保留插件目录中的 `data.json` 和 `import-*.json`，以及[归档文件夹](#文件保存在哪里)中的全部记录、笔记和附件。
2. **更新插件**　在 **设置 → 第三方插件** 中检查更新。手动升级时先停用插件，仅替换 [`main.js`](https://github.com/dtta520-cpu/obsidian-wechat-history/releases/download/0.9.0/main.js)、[`manifest.json`](https://github.com/dtta520-cpu/obsidian-wechat-history/releases/download/0.9.0/manifest.json) 和 [`styles.css`](https://github.com/dtta520-cpu/obsidian-wechat-history/releases/download/0.9.0/styles.css)，再启用。可用 [SHA256SUMS.txt](https://github.com/dtta520-cpu/obsidian-wechat-history/releases/download/0.9.0/SHA256SUMS.txt) 校验下载文件。
3. **统一各端版本**　0.8.0 及更早版本无法读取 0.9.0 的大型导入队列和单篇增量记录。请先完成各端升级和同步，再继续归档。同步服务是否包含插件目录取决于你的设置。

插件只能识别已经同步到本地的改动。请避免同时编辑同一任务。遇到记录变化提示时，先记下尚未保存的勾选，等同步完成再点 **重新载入任务**。重新载入会放弃面板中尚未写入的改动。

### 使用

#### 只保存一篇文章

1. 打开“微信公众号归档”面板，粘贴这篇文章的链接。
2. 点击 **保存单篇文章**，等待正文和图片保存。
3. 点击 **打开刚保存文章** 查看笔记。

单篇保存直接请求文章页面，不读取微信缓存。已保存的同来源笔记及你的修改会保留。遇到验证、作者限制或删除页面时会停止并提示。可在设置中关闭 **下载图片**。

单篇保存和批量导入共用各公众号的单篇归档，历史和合集另有索引。页面提供统一文章标识时，长短链接可匹配到同一篇笔记。

#### 批量导入链接

1. 点击 **批量导入链接**，粘贴文本或选择 UTF-8 编码的 TXT 或 Markdown 文件。单次最多 32 MiB。
2. 点击 **离线解析**。插件只在本地提取微信文章链接、清除会话参数、合并重复项，核对已有记录和笔记。无法离线识别的短链接会标为“待识别”，确认前不会访问微信。
3. 取消勾选不需要的链接，核对总数和本批上限，再点击 **确认归档**（按钮会显示本批链接数）。结果按公众号写入各自的单篇归档。此流程不读取微信缓存，也不拉取历史目录。本地记录或文章页面提供统一标识时，才能确认不同链接是否指向同一篇文章。
4. 每批开始前会再核对本批文章的本地笔记。已确认归档的文章会跳过，空出的位置不会从下一批补入。下一批仍需手动确认。
5. 重启后点击 **继续上次导入** 核对未完成项。未能识别公众号的短链接也保留在列表中，需再次确认才会请求。其他失败链接可重新粘贴核对。**清除待导入列表** 不会删除笔记、附件或任务记录。

确认后，小列表保存在插件设置中。达到 500 条或链接列表的 JSON 超过 32 KiB 时，插件将清理后的公开链接单独写入插件目录的 `import-*.json`，设置中仅保留文件标识、校验值、保存目录和进度。按顺序继续导入时只更新进度，队列文件中可能仍包含已完成的链接。全部完成、替换或清除时，插件只移除通过校验的旧队列文件。旧版大列表在加载时自动迁移。若队列缺失或被改动，请先核对同步及备份。

#### 保存一个公众号的历史文章

1. 登录电脑微信。Mac 需使用微信 4.x，并允许 Obsidian 读取微信网页缓存。
2. 点击 Obsidian 左侧归档图标，或右下角的 **微信公众号归档** 按钮。也可以在命令面板搜索 **打开归档面板**。
3. 粘贴目标公众号任意一篇文章的链接，例如 `https://mp.weixin.qq.com/s/...`。
4. 直接点击 **获取文章目录**。插件先尝试已有微信连接。连接有效时直接读取目录，无需预先复制主页链接。
5. 只有提示未连接时，才在电脑微信内找到该公众号并打开可向下翻动的历史文章页，也可尝试从文章顶部的公众号名称进入。向下翻动几屏后返回 Obsidian，插件会自动重试一次。
6. 若仍未连接，点击 **复制备用主页链接**，把链接发到微信文件传输助手，在 **电脑微信内部** 打开，再点击 **重新检测连接**。若微信提示操作频繁，请等待后再打开主页，不要连续重试。
7. 初次获取目录时可以边看边选，点击 **停止拉取并保存所选** 或在本批结束后点击 **保存所选文章**。获取目录只列出文章，不会批量下载正文。已有完整目录时，刷新中的选择要等目录核验结束后才能保存。

自动重试仅属于你刚刚发起的目录请求，有效期为 10 分钟，不轮询缓存。点击 **取消等待** 可终止重试。更换链接、保存文件夹或发起单篇保存也会取消等待。验证、频率限制、系统权限错误及已开始分页后的错误不会自动重试。等待连接不会覆盖已有目录或索引。

列表只渲染视口附近的行。聚焦复选框后可用方向键、Page Up / Page Down、Home / End 移动，用空格切换勾选。**全选当前结果** 作用于全部匹配项，包括屏幕之外的文章。**勾选当前未保存** 会跳过访问受限和文件冲突项。**清空全部勾选** 也会清除筛选范围外的选择。

点击 **停止拉取并保存所选** 并确认预览后，插件会等当前请求结束，再保留目录并处理本批确认的文章。再次点击 **停止** 可取消这次等待中的保存。遇到验证、频率限制或其他拉取错误时，也会取消等待中的保存并提示原因。

#### 切换任务和检查新增

1. 在 **本地任务** 中选择公众号的历史目录、合集或单篇归档记录。**刷新列表** 只查看当前保存文件夹下各公众号的归档记录，切换时会恢复未完成的勾选。两项操作都无需联网。
2. 公众号历史目录已加载到末页后，可以点击 **检查新增**。插件从最新一页开始，遇到整页已知文章或末页就停止，将新条目加入原目录。中断或遇到无法核实的条目时保留原目录。若要核对较早的变动，请用 **完整刷新**。
3. **只看新增** 保留历次检查及完整刷新发现、仍待归档的文章，重启或再次检查新增为零时仍可查看。仅看上一次增量检查的结果时，在状态菜单选择 **本次新增**。可组合标题、状态和日期筛选。点击统计数字也能切换状态。日期按北京时间计算，包含起止当天，也可以只填一端。设定日期后会隐藏发布日期未知的条目。
4. 新增文章默认不勾选。点 **保存所选文章** 核对本批清单。**仅勾选** 包括筛选外的勾选项，**当前筛选** 覆盖所有匹配项，**整个任务** 覆盖当前目录。只有点确认才会启动本批。

#### 分批保存示例

在目录中勾选 8 篇未保存的文章，点击 **保存所选文章**，选择 **仅勾选** 和 **5 篇**。预览只列出本批 5 篇。确认后，余下 3 篇留待下一次手动保存。

![0.9.0 保存文章预览，8 篇待处理，本批 5 篇，剩余 3 篇](https://raw.githubusercontent.com/dtta520-cpu/obsidian-wechat-history/HEAD/docs/images/batch-preview.png)

*上图使用离线模拟数据。筛选后，**仅勾选** 仍包含已勾选但被筛选隐藏的文章。只想处理当前匹配项时，请选 **当前筛选**，再核对标题。*

#### 分批处理与微信限制

- 每批默认 **10 篇**，可选 **5、10 或 30 篇**。单次操作最多读取 **20 页目录**、请求 **30 篇正文**、发起 **150 次图片请求**。目录和正文请求串行发送，间隔至少 5 秒。图片请求串行发送，间隔至少 600 毫秒。
- 达到上限会暂停，请稍后手动继续。经核对的正文先保存，随后处理图片。图片超过预算时，点击 **补齐图片** 继续未处理部分，已完成的正文和图片会复用。检查新增达到上限且仍无法核实旧目录时，保留旧目录，改用分批完整刷新。
- 收到验证页或限流信号时立即停止整批操作。按微信提示完成验证。限流后插件至少暂停 15 分钟，服务器要求更长时按其时间等待。暂停时间保存在设置中，重启后仍有效。倒计时期间联网按钮停用，仍可查看笔记、离线解析链接和检查归档。到期后手动继续。
- 这些上限用于减少请求，无法保证微信不会触发风控。日常先用 **检查新增**，大目录先筛选再勾选，避免连续发起批量任务。

#### 检查归档与补图

两种检查都只读、离线。插件会重新读取当前公众号文件夹及普通子目录中的 Markdown 笔记，按 YAML 属性 `article_id` 识别改名或移动的笔记，并核对本地附件是否存在。请保留该属性。隐藏目录、附件文件夹和其他公众号文件夹不参与笔记匹配。

| 何时使用 | 选择 | 怎样检查图片 |
| --- | --- | --- |
| 日常核对、整理笔记后复查 | **检查归档** | 同一会话内可复用未变化图片的检查结果 |
| 恢复备份后、同步后对图片有疑问 | **完整检查** | 重新读取图片文件头，即使时间戳没变 |

1. 筛选 **完整性异常**、**笔记缺失**、**重复笔记** 或 **待补图**。可点击 **打开** 或 **查看副本** 逐份核对。缺失图片按文件去重，另列受影响的文章数。**疑似空正文** 和 **图片异常** 只作提示，文件头检查无法发现所有损坏。
2. 要更新记录，点击 **预览修复**，核对后点击 **确认更新索引**。这一步保留笔记和附件。重复或来源冲突的文件请手动核对，缺失笔记可重新勾选保存。
3. 要联网下载缺图，先开启 **下载图片**，再点 **补齐图片**，核对范围和可能需要重读的原文数。插件会核对文章和图片标识，复用已有附件，只修改匹配的图片引用。重复、来源冲突或补图期间被编辑的笔记会跳过。

0.6.0 起会记录下载失败的图片指纹。更早版本仅对归档生成的、带宽度标记且符合微信域名限制的远程图片重试。主动关闭图片下载时保留的远程图片不参与补图。

#### 重试失败项和查看进度

**重试失败文章** 和 **补齐图片** 均先预览范围。有勾选时默认仅处理勾选项，未勾选时默认当前筛选。当前范围没有可处理项时，可切换范围再确认。文章重试跳过作者限制和来源冲突项。已尝试但保存失败或受限的文章会退出本批勾选，来源冲突项仍保留勾选，便于手动核对。网络中断或达到上限后，用 **保存所选文章** 继续处理剩余勾选。

面板和索引显示文章状态、待补图篇数及本地图片数。图片按文件名去重，旧记录可通过检查归档更新统计。大目录的最新进度以面板为准。平均下载速度按实际下载量计算，剩余时间按已处理篇数估算，可能随网速和单篇图片数量变化。

#### 只保存某个合集的文章

在同一输入框粘贴微信原生合集链接（路径为 `/mp/appmsgalbum`，包含 `__biz` 和 `album_id`），点击 **获取文章目录**，即可边拉取边勾选。停止后同样保留已取得的部分合集目录。

公开合集通常无需先打开微信主页或扫描本机缓存。插件会自动翻页。中途失败、重复页或篇数不符不会被标记为完整目录。微信要求验证或拒绝访问时，插件会提示并停止。

每个合集有独立的索引和进度文件，不覆盖公众号历史索引。相同文章共用笔记和附件。当前不自动解析公众号自定义菜单、第三方专题页或后台分组。

#### 中断、继续与刷新

- 首次获取目录时点击 **停止**，会保留已取得的部分目录和勾选。部分目录仍可用来保存所选文章。保存正文不会补全目录。
- 已有完整目录时，新数据会暂存在独立进度文件中。只有核验通过才替换原目录。停止、限流、验证或核验失败时可继续使用原目录和索引。
- 点击 **继续刷新** 时，历史目录会核对首页和上批最后一页，复核页计入 20 页上限。边界变化或旧断点缺少证据时，保留原目录和勾选，请点击 **从头刷新**。边界校验无法发现两个锚点之间的所有改动。合集续读会重新核对首页和可用的总篇数，发现变化时请从头刷新。
- 目录和处理进度分批写入，暂停、出错或完成时再次保存。重启后可离线恢复最近的进度和未完成的选择。意外退出时，最后一次写入之后的目录页可能需要重新读取。
- 刷新同一目录时，已勾选但尚未保存的文章会随分页按文章标识恢复。面板中的“等待目录匹配”指尚未重新出现的旧勾选。点击 **清空全部勾选** 也会取消这些待匹配项。
- 批量保存前先记录所选范围，再分批更新进度。停止、出错或完成时保存最新进度。意外退出后，插件会核对笔记中的 `article_id`，跳过已经保存的文章。
- 已有同来源笔记及使用者修改会保留。文件来源冲突时，插件保留原文件并继续处理下一篇。仅下载本批预览中确认的文章。

### 文件保存在哪里

默认保存到笔记库的 `公众号归档` 文件夹。可在插件设置中修改 **保存文件夹**。以下是同一公众号包含历史、单篇和合集任务时的示例，文件按需生成。

```text
公众号归档/
└─ 城市漫游指南/
   ├─ 2026-11-09 沿江散步，从老码头到图书馆 [a1b2c3d4e5].md
   ├─ 附件/
   ├─ 公众号归档索引.md
   ├─ 归档记录.json
   ├─ 归档记录.勾选.json
   ├─ 归档记录.进度.json
   ├─ 归档记录.刷新中.json
   ├─ 单篇归档索引.md
   ├─ 单篇归档记录.json
   ├─ 单篇归档记录.进度.json
   ├─ 合集-城市散步 [12345].md
   └─ 合集-12345-归档记录.json
```

- **批注**　请写在索引的“我的批注”下，避开自动生成区域。迁移旧索引或手动更新已有索引时，内容有变化会先在同目录保存带时间戳的 `.bak` 备份。遇到冲突时先将手改的索引另存并移开，再检查归档、预览修复。
- **勾选和进度**　500 篇起，勾选和刷新中的勾选各有独立文件。已有 5,000 篇的任务优先将保存、补图和单篇追加写入增量记录。累计变更达到阈值或单篇增量超过 96 KiB 时，插件会合并主记录。`单篇归档记录.进度.json` 可能包含尚未合并的新文章，请连同主记录备份和同步。
- **索引**　大目录的 Markdown 索引保留上次快照。面板显示 **更新索引** 时，点击并确认即可同步最新的笔记链接。检查新增为零时，保留原主目录和索引。
- **导入列表**　插件设置和大队列文件位于 `.obsidian/plugins/wechat-history-archive/`。若需跨设备继续导入，确认同步服务已覆盖 `data.json` 和 `import-*.json`。

### 离线性能测试

在内存笔记库中使用相同的模拟数据，对比 0.8.0 与 0.9.0。每组运行 3 次，耗时取中位数。测试未向微信发送请求，实际耗时会受设备、磁盘和网络影响。

| 操作 | 5 万条，0.8.0 → 0.9.0 | 10 万条，0.8.0 → 0.9.0 |
| --- | ---: | ---: |
| 启动插件并恢复待导入列表预览 | 960 → 530 毫秒 | 1,850 → 1,051 毫秒 |
| 已有单篇归档追加 5 篇，含预览和确认 | 1,132 → 483 毫秒 | 1,957 → 1,020 毫秒 |
| 本次追加写入的记录和索引数据量 | 19.38 MiB → 1.87 KiB | 38.84 MiB → 1.88 KiB |

首行按待导入链接数计，后两行按归档中已有的文章数计。写入量仅统计本批主记录、增量记录和索引的 UTF-8 字节，不含正文、图片、设置及后续合并。可用 [导入基准脚本](https://github.com/dtta520-cpu/obsidian-wechat-history/blob/0.9.0/benchmarks/import.mjs) 测试当前版本。

### 常见问题与限制

| 提示或现象 | 说明或处理方式 |
| --- | --- |
| 已保存但索引里没有新文章 | 查看面板进度，点击 **更新索引** 并确认。若上次修复中断，请先重新检查归档。 |
| 任务记录已变化 | 等待同步完成，点击 **重新载入任务** 并核对勾选。详见[升级与多设备同步](#升级与多设备同步)。 |
| 待导入列表缺失或已变化 | 核对保存目录和插件目录的同步状态，从同一份备份恢复设置和队列文件。也可在保留原始链接后清除列表并重新导入。 |
| 未连接到可用的微信页面 | 在电脑微信内重新打开目标公众号主页，翻动几屏后再获取目录。 |
| 没有找到支持的网页缓存 | 请核对 Windows 或 Mac 微信版本及缓存读取权限。微信版本变化可能导致缓存布局不兼容。 |
| 微信要求验证或访问频率受限 | 在微信中完成验证，或暂停一段时间再试。已保存的文章会保留。 |
| 作者隐私设置限制、文章删除或其他访问限制 | 记录不可访问状态，不把空白页面保存为成功笔记。插件不绕过这些限制。 |
| 图片下载失败 | 保留允许的远程图片链接，并在记录中写明原因。远程图片不能离线显示。 |
| 排版与原网页不同 | Markdown 以阅读为主，改善空白、强调、表格及图片布局，但不完全复刻微信模板的背景、字体和定位效果。 |
| 音频或视频没有下载 | 保留原文入口和可提取的文字介绍，不下载音视频本体，也不生成转写。 |

0.9.0 的自动化测试使用模拟 Obsidian 环境，尚未覆盖所有 Windows 和 macOS 实机环境。微信接口和缓存格式可能变化。此前版本的实机记录见 [Mac 使用说明](MACOS.md)。

### 隐私、账号与网络

**账号与费用。** 获取整个公众号的历史目录需要本人已登录的电脑微信。公开单篇及合集通常不需要。插件不要求单独注册账号、API 密钥、订阅或付费服务。

**网络请求。** 识别公众号、获取目录、检查新增、保存文章和主动补图会通过 HTTPS 访问下列域名。

- `mp.weixin.qq.com` 用于访问文章、账号信息、公众号历史目录和合集目录。
- `qpic.cn`、`qlogo.cn`、`res.wx.qq.com` 及其子域名用于下载文章图片。

微信页面会话参数只发送至 `mp.weixin.qq.com`，重定向地址会经过校验。

**笔记库外文件。** 历史目录功能只读检查电脑微信的网页缓存，用于匹配你已打开的目标公众号页面。单篇保存、批量导入链接和公开合集都不扫描这些缓存。Windows 上的检查范围如下。

```text
%APPDATA%\Tencent\xwechat\radium\web
%APPDATA%\Tencent\xwechat\radium\cache
%APPDATA%\Tencent\WeChat\XPlugin\Plugins\Radium
%APPDATA%\Tencent\WeChat\XPlugin\Plugins\XWeb
%APPDATA%\Tencent\WeChat\Cache
```

在 macOS 上，实验性适配仅读取微信 4.x 的以下两个缓存目录。

```text
~/Library/Containers/com.tencent.xinWeChat/Data/Documents/app_data/radium/web
~/Library/Containers/com.tencent.xinWeChat/Data/Documents/app_data/radium/cache
```

Mac 读取 Chromium Simple Cache v5 的 URL key，不扫描响应正文。不兼容的格式和权限不足会提示并停止。

插件只读访问上述目录，并跳过聊天数据库、登录数据库、独立 Cookie 数据库和聊天附件目录。会话参数只在内存中使用，不写入设置、笔记或进度文件。粘贴链接在保存设置前会去除会话及追踪参数，旧配置在启动时也会清理。新归档的正文和表格中的微信文章超链接也会清理这些参数。普通保存会保留已有笔记。主动点击“补齐图片”时，插件会下载匹配的附件，并在必要时修正对应的图片引用。

**本地保存与同步。** 文章、图片、公共来源链接、索引和进度通过 Obsidian 接口写入所选的笔记库文件夹。插件设置和待导入队列保存在插件目录。同步范围取决于笔记库的配置。

写入前，插件会核对已载入的任务记录、进度和勾选。这项检查只能发现已同步到本地的变化。处理冲突时请参阅[升级与多设备同步](#升级与多设备同步)。

**连接重试。** 主动获取历史目录但未连接时，返回 Obsidian 可触发一次缓存检查和目录重试。等待超过 10 分钟、取消或更换来源后不再自动重试。连接提示只保存在内存中，不自动打开微信、发送消息或操作鼠标键盘。

**剪贴板与其他服务。** 只有点击复制按钮时，插件才把生成的公开链接写入剪贴板，不读取剪贴板。没有广告、遥测、分析服务、AI 调用、第三方上传或后台下载，也不会自行更新依赖库。

本项目由独立开发者维护，与微信及 Obsidian 官方无隶属关系。仓库和发布包不包含使用者的微信缓存、会话参数、归档文章或笔记库配置。

### 开发与许可证

开发环境需要 Node.js 22 或以上版本。

```sh
npm ci
npm run check
```

另可运行 `npm run benchmark`，分别用本地生成的 5 万和 10 万篇文章测试列表、筛选、勾选写入、模拟分页、正文转换、图片复用和完整性检查。`npm run benchmark:import` 可单独检查同等规模的待导入队列和单篇归档，每次确认 5 条，统计写入量并验证重启恢复。两组测试均使用内存笔记库，不含真实网络和磁盘延迟。

构建产物位于 `dist/wechat-history-archive/`。运行所需第三方库已打包到 `main.js`，最终用户不需要开发环境。测试使用虚构会话和本地样例，不连接实际微信账号。构建会将 CSS 解析依赖中的动态错误类型查找替换为静态映射，保留依赖许可，并在上游代码变化时停止构建。

发布标签必须与 `manifest.json` 的版本完全一致，例如 `0.9.0`，不加 `v` 前缀。社区安装要求 Release 单独附上 `main.js`、`manifest.json` 和 `styles.css`。

采用 [MIT 许可证](LICENSE)。项目及第三方许可全文包含在 `main.js` 的注释中。手动安装包还附带 `LICENSE` 和 `THIRD-PARTY-NOTICES.txt`。更新记录见 [CHANGELOG.md](https://github.com/dtta520-cpu/obsidian-wechat-history/blob/HEAD/CHANGELOG.md)。

问题反馈请使用 [GitHub Issues](https://github.com/dtta520-cpu/obsidian-wechat-history/issues)。请勿在公开反馈中附上会话参数、原始缓存、私人文章内容或笔记库配置。

---

## English

Save WeChat Official Account articles as **Markdown notes in Obsidian**, with the original link and optional local images. The same package runs on **Windows and macOS with Obsidian desktop 1.8.0 or later**.

**[Download 0.9.0](https://github.com/dtta520-cpu/obsidian-wechat-history/releases/download/0.9.0/wechat-history-archive-0.9.0.zip)** · [Community listing](https://community.obsidian.md/plugins/wechat-history-archive) · [Upgrading and syncing](#upgrading-and-syncing) · [Release notes](https://github.com/dtta520-cpu/obsidian-wechat-history/releases/tag/0.9.0)

### Quick start

[Install and enable the plugin](#installation). Click the archive icon in the left ribbon or search the command palette for **打开归档面板** (open archive panel). The interface is in Chinese.

Public articles and albums usually work without a login. Sign in to desktop WeChat to browse an account’s history or check for new posts.

| Task | Steps in the panel |
| --- | --- |
| [One article](#save-one-article) | Paste its URL → **保存单篇文章** → **打开刚保存文章** |
| [Import links](#import-links-from-text-or-a-file) | **批量导入链接** → paste or choose a file → **离线解析** → review and confirm |
| [History](#archive-account-history) | Paste an article URL → **获取文章目录** → select articles → **保存所选文章** |
| [Album](#archive-one-album) | Paste the album URL → **获取文章目录** → select and confirm |
| [New posts](#return-to-a-task-and-check-for-updates) | **本地任务** → choose a completed history → **检查新增** → **只看新增** |
| [Check notes](#check-archive-integrity) | **检查归档** → filter by **完整性异常** → review duplicates and missing images |

Fetching a catalog or checking for new posts updates the list. Select articles and confirm the batch to save the full text.

### Changes in 0.9.0

- **Sync conflicts.** If task files change locally, the plugin stops the write. Let sync finish and reload the task before continuing.
- **Duplicate requests.** Link imports check local notes again before each batch. If an article is already saved, the plugin skips it and leaves the next batch untouched.
- **Large queues.** The plugin stores the list separately and tracks your position between batches. After restarting, select **继续上次导入** to review the remaining links.
- **Single-article saves.** Tasks with at least 5,000 articles record additions incrementally. Use **更新索引** to refresh the Markdown snapshot.
- **Image checks.** A quick check reuses results for unchanged files. Use **完整检查** to read image headers again after restoring a backup.

[Offline benchmarks](#offline-benchmarks) · [Changelog](https://github.com/dtta520-cpu/obsidian-wechat-history/blob/HEAD/CHANGELOG.md)

### Requirements

- Windows or macOS desktop. Linux and mobile are unsupported. Obsidian runs the plugin directly. You do not need Python, Node.js, Docker or an external service.
- Account history requires a signed-in desktop WeChat client and a readable web cache. Earlier tests covered Windows WeChat 4.1.6.14 and Mac WeChat 4.2.1. See the [Mac setup notes](MACOS.md) for cache access and limitations.
- Fetching a catalog, saving new articles and downloading images require internet access. Saved notes and local images remain available offline.

### Installation

#### Community directory

Open **Settings → Community plugins** in Obsidian, search for **WeChat Official Account Archive**, then install and enable it. You can also use **Add to Obsidian** on the [community listing](https://community.obsidian.md/plugins/wechat-history-archive). The directory may show a new version later than GitHub.

#### First manual installation

1. Download [wechat-history-archive-0.9.0.zip](https://github.com/dtta520-cpu/obsidian-wechat-history/releases/download/0.9.0/wechat-history-archive-0.9.0.zip). GitHub’s “Source code” archives require a separate build.
2. Extract the `wechat-history-archive` folder into `.obsidian/plugins/` in your vault. If you use a custom configuration directory, substitute its name for `.obsidian`.
3. Check that `.obsidian/plugins/wechat-history-archive/main.js` sits alongside `manifest.json` and `styles.css`. Restart Obsidian and enable the plugin.

#### Upgrading and syncing

1. Back up `data.json` and any `import-*.json` files in the plugin directory. Keep your archive’s task records, notes and attachments together.
2. Check for updates in **Settings → Community plugins**. For a manual upgrade, disable the plugin, replace only [`main.js`](https://github.com/dtta520-cpu/obsidian-wechat-history/releases/download/0.9.0/main.js), [`manifest.json`](https://github.com/dtta520-cpu/obsidian-wechat-history/releases/download/0.9.0/manifest.json) and [`styles.css`](https://github.com/dtta520-cpu/obsidian-wechat-history/releases/download/0.9.0/styles.css), then enable it again. Check your downloads against [SHA256SUMS.txt](https://github.com/dtta520-cpu/obsidian-wechat-history/releases/download/0.9.0/SHA256SUMS.txt).
3. Upgrade all devices and wait for sync to finish before resuming. Versions up to 0.8.0 cannot read the new large queues and incremental single-article records. If you need to resume imports on another device, make sure your sync settings include the plugin’s queue and settings files.

Avoid editing the same task simultaneously. The plugin can only detect changes that have reached this device. If it reports a conflict, note any pending selections, let sync finish and click **重新载入任务** (reload task). Reloading discards unsaved panel changes.

### Usage

#### Save one article

Paste the article URL and click **保存单篇文章** (save this article). After saving, click **打开刚保存文章** (open saved article). The image-download setting also applies to single articles.

This path does not enumerate history or scan WeChat caches. Public articles usually need no login. Verification, deleted pages, and author restrictions are reported without bypassing access controls.

Direct saves and link imports share `单篇归档记录.json` and `单篇归档索引.md` in each account folder. History and album tasks have separate indexes. When the page exposes a stable article ID, short and long links reuse the same note, including during later batch saves. Existing notes and user edits are preserved.

#### Import links from text or a file

Open **批量导入链接**. Paste text or select a UTF-8 TXT or Markdown file up to 32 MiB. **离线解析** extracts public article URLs, strips session fields, deduplicates entries and checks local records. Unresolved short URLs are labelled separately. The preview uses no network requests.

Review the checked links across all pages, choose a batch size and click **确认归档** (confirm import). Articles go into each account’s single-article task. This workflow skips history and WeChat cache discovery. Different URLs can resolve to the same article only when the page or a local record provides its identity. Before each batch the plugin checks local notes for the confirmed items again. Skipped items leave their slots empty. Use **继续上次导入** to review unfinished links, including short links whose account could not be identified. Confirm manually to continue. **清除待导入列表** clears only the queue.

Small queues stay in the settings. At 500 links or above 32 KiB of serialized URLs, sanitized public links go into an `import-*.json` file in the plugin directory. Settings retain the file reference, checksum, destination and cursor. The file can include completed URLs until the queue is finished, replaced or cleared. The plugin removes only a verified queue file. Large legacy queues migrate on load.

#### Archive account history

1. Sign in to your own desktop WeChat account. Mac WeChat 4.x history needs a readable web cache after the account homepage is opened.
2. Click the archive icon in the left ribbon or the **微信公众号归档** status-bar button. The **打开归档面板** command opens the same panel.
3. Paste a public article URL from the target account, such as an `https://mp.weixin.qq.com/s/...` URL.
4. Click **获取文章目录** (fetch directory) directly. The plugin first checks for a usable WeChat session. If it finds one, it can load the catalog straight away.
5. Only if connection guidance appears, open that account's scrollable history page inside desktop WeChat. The account name at the top of an article is another possible entry point. Scroll down, then return to Obsidian for one automatic retry.
6. If it still cannot connect, click **复制备用主页链接** (copy backup homepage), send it to WeChat's File Transfer Assistant, open it inside desktop WeChat, then click **重新检测连接** (retry connection). If WeChat says the requests are too frequent, wait before opening the homepage again.
7. Pages appear as they arrive, and you can search and select immediately. Click **停止拉取并保存所选** (stop fetching and save selected), or wait for the directory to finish and click **保存所选文章** (save selected). Fetching the directory does not save article bodies.

The automatic retry expires after 10 minutes and never polls caches. **取消等待** (cancel waiting), changing the source or output folder, or starting a single save cancels the pending retry. Verification, rate limits, system permission errors, and failures after pagination begins are not retried automatically. Waiting for context preserves the existing directory and index.

If the normal account page does not provide a compatible cache entry, try the backup link. You may need to reopen the page when the session expires.

The virtual list renders the rows near the viewport. Focus a checkbox to move with the arrow keys, Home, End, Page Up and Page Down. Space toggles the selection. **全选当前结果** selects every match including off-screen entries. **勾选当前未保存** selects unsaved matches except restricted or conflicting entries. **清空全部勾选** clears the entire selection. Filtering retains checked entries and new articles start unchecked.

#### Return to a task and check for updates

Use **本地任务** to switch between account histories, albums and single-article records. **刷新列表** scans the account folders directly under the configured output folder. Both actions work offline.

After a history reaches the last page, use **检查新增** to check the latest pages. The check stops at a page of known articles or the end of the list. It keeps the old catalog if interrupted or unable to verify entries. Use **只看新增** to keep unsaved additions visible across checks, full refreshes and restarts. Choose **本次新增** in the status menu for just the latest incremental check. Use **完整刷新** to check for older changes.

Combine title, status, pending additions and either or both date limits. Click a counter to filter by status. Dates include both endpoints in Beijing time (UTC+8). Entries without a date are excluded when a date limit is set. The preview includes hidden choices in **仅勾选** (checked only). You can also select **当前筛选** (all matching rows) or **整个任务** (the entire task). Confirm the displayed batch before it runs.

#### Batches and WeChat limits

In the [sample preview](#分批保存示例), eight articles are selected. Choosing **仅勾选** (checked only) and **5 篇** (five articles) lists exactly five titles. **确认保存文章（5）** saves this batch. The remaining three need a separate confirmation.

Batches default to **10 articles**. Choose **5, 10 or 30** in the preview. Each action is limited to **20 directory pages**, **30 article bodies** and **150 image requests**. The plugin saves a verified body before processing images. Use **补齐图片** to resume pending images after a pause. Requests run in sequence with at least five seconds between page or article requests and 600 ms between image requests. Resume manually after a pause. If a recent check reaches the page cap before confirming the overlap, use a full refresh in batches.

Verification or a rate limit stops the whole batch. Complete any verification in WeChat. For rate limits the plugin saves a pause of at least 15 minutes across restarts and respects longer server retry times. The countdown disables network actions while local checks and link parsing remain available. Resume manually when the timer expires. These safeguards reduce requests. WeChat can still apply its own restrictions.

#### Check archive integrity

**检查归档** reads Markdown notes in the account folder and its regular subfolders, checks the YAML `article_id` and verifies local image references using the plugin's filename format. It identifies renamed notes even without the original filename suffix. Keep the YAML ID and the note in the same account folder. The check reports missing notes, duplicates, source conflicts, unreadable files and missing attachments. It flags potentially empty bodies and suspect or unreadable image headers for review. Each check reads the notes and verifies attachment presence. In the same session **检查归档** can reuse header results for unchanged images. Use **完整检查** after restoring a backup or if file timestamps might be misleading. It reads the image headers again. Header checks cannot catch all damage. Use **打开** to open a verified note or **查看副本** to inspect copies individually.

Use the status filter to review issues. Checking is offline and read-only. Select **预览修复** and then **确认更新索引** to write the task record and update the generated index. If a repair was interrupted, run the check again before confirming. This leaves notes and attachments untouched. Review duplicate notes and conflicts manually. Missing notes can be selected and saved again.

#### Retry and track progress

Retries default to checked items when any are selected and to filtered results otherwise. Review the scope and confirm the batch. **重试失败文章** retries recorded failures, skipping restricted articles and file conflicts. A completed failure or restricted response clears that selection. File conflicts and unfinished work stay checked. With image downloads enabled, **补齐图片** can fetch the source article to match a missing attachment by its URL fingerprint. It verifies the article ID, reuses available images and only changes matching image destinations. Duplicate notes and concurrent edits cause a skip. For older records without per-image identifiers, recovery uses the archive's sized Markdown image format and allowed hosts. Intentional remote-only saves are excluded.

The panel and index show counts for this task. Image counts use the distinct filenames recorded for a task. Run the offline check to refresh older counts. Batch saves and image retries show average downloads per minute and estimate the remaining time from processed notes, including skipped notes. Network conditions and image sizes can change the estimate.

#### Resume or refresh a catalog

During the first scan, confirming **停止拉取并保存所选** stops pagination after the current request, retains its entries and saves the confirmed batch. Press **停止** again to cancel the queued save. Verification, rate limits or other fetch errors also cancel it.

A first scan keeps partial results available after a stop. A full refresh stages new data separately until the result is verified. Existing directories and indexes stay available if that refresh stops or fails. New selections made during a staged refresh can be saved once the refresh completes. Use **继续刷新** to resume from a valid checkpoint or **从头刷新** to start over. History continuation checks the first and last saved page within the same 20-page budget. An unverifiable or shifted boundary keeps the old snapshot and selections. Changes away from those boundaries may require a full refresh. Album continuation rechecks the first entry and reported count when available. Directory progress is written in batches and on pause, error or completion. After a crash the last few pages may need to be read again.

Unfinished selections are restored by article ID as pages arrive. **清空全部勾选** also clears selections still waiting for a matching page. Bulk saves record the selection before downloading, batch progress writes, and flush on stop, error, or completion. After an unexpected exit, the plugin checks the `article_id` in each note to avoid downloading it again. If a file belongs to a different article, the plugin keeps the file and moves to the next article.

#### Archive one album

Paste a native WeChat album URL containing `/mp/appmsgalbum`, `__biz`, and `album_id`, fetch its directory, and select articles while pages arrive. Stopping retains a selectable partial album catalog. Public albums normally work without a WeChat login or cache scan. If WeChat requests verification or denies access, the plugin stops and reports the condition.

Pagination preserves album order and checks the reported count when available. Incomplete, repeated, or inconsistent pages are not marked complete. Each album has its own index and progress record. Custom menus, third-party topic pages, and unpublished backend groups are not supported.

#### Storage and settings

Each account has a folder under `公众号归档` in your vault by default. It holds the notes, task indexes, JSON records and an `附件` folder for images. The plugin settings let you choose another output folder or disable image downloads.

- **Personal annotations.** Write under **我的批注**, outside the generated section. The plugin checks the section before replacement and preserves conflicting files. Migration and manual rebuilds create a timestamped `.bak` copy when changing an existing index.
- **Selections and progress.** From 500 articles, selections use a separate `.勾选.json` file. A refresh can create a `.刷新中.json` file. Keep all task files together, including `.进度.json`. For large single-article tasks, `单篇归档记录.进度.json` can contain new articles awaiting a merge.
- **Large tasks.** With at least 5,000 articles, batch saves, image retries and new single articles can write incremental progress. The plugin periodically merges it into the main record, including when single-article changes exceed 96 KiB. The panel shows current status. Use **更新索引** to refresh the Markdown snapshot.

### Offline benchmarks

The following measurements compare 0.8.0 and 0.9.0 on identical synthetic data in an in-memory vault. Times are medians of three runs. No requests reached WeChat. Real performance depends on your device, storage and network.

| Operation | 50,000 items, 0.8.0 → 0.9.0 | 100,000 items, 0.8.0 → 0.9.0 |
| --- | ---: | ---: |
| Start plugin and restore the import preview | 960 → 530 ms | 1,850 → 1,051 ms |
| Append five articles, including preview and confirmation | 1,132 → 483 ms | 1,957 → 1,020 ms |
| Task records and index data written during that append | 19.38 MiB → 1.87 KiB | 38.84 MiB → 1.88 KiB |

The first row counts queued links. The other rows count articles already in the single-article task. Write sizes measure UTF-8 data sent to the record, progress and index files. They exclude notes, images, settings and later merges. See the [import benchmark](https://github.com/dtta520-cpu/obsidian-wechat-history/blob/0.9.0/benchmarks/import.mjs).

### Privacy, network, and filesystem disclosures

#### Accounts and payments

Full-account history requires the user's own logged-in desktop WeChat client. Public individual articles and albums usually do not. There is no separate plugin account, API key, subscription, or payment. Verification requested by WeChat must be completed in WeChat.

#### Network requests

Identifying accounts, fetching directories, checking updates, saving articles and repairing images use HTTPS connections to the following hosts.

- `mp.weixin.qq.com` for article pages, account information, history, and album directories.
- `qpic.cn`, `qlogo.cn`, `res.wx.qq.com`, and their subdomains for article images.

WeChat session parameters are sent only to `mp.weixin.qq.com`. Redirect destinations are validated. Node HTTPS is used on desktop to enforce redirect boundaries, timeouts, and response-size limits without weakening TLS.

#### Files outside the vault

Full-account discovery uses Node filesystem APIs to **read** existing WeChat web caches outside the vault. On Windows the plugin checks the following directories.

```text
%APPDATA%\Tencent\xwechat\radium\web
%APPDATA%\Tencent\xwechat\radium\cache
%APPDATA%\Tencent\WeChat\XPlugin\Plugins\Radium
%APPDATA%\Tencent\WeChat\XPlugin\Plugins\XWeb
%APPDATA%\Tencent\WeChat\Cache
```

Experimental support for Mac WeChat 4.x is limited to these two directories.

```text
~/Library/Containers/com.tencent.xinWeChat/Data/Documents/app_data/radium/web
~/Library/Containers/com.tencent.xinWeChat/Data/Documents/app_data/radium/cache
```

On Mac, only Chromium Simple Cache v5 URL keys are read, not response bodies. Unsupported formats and permission failures stop history discovery with an explanation. See [MACOS.md](MACOS.md) for validation limits.

This reuses the session of an account page the user has already opened. The plugin does not modify these directories. It skips chat databases, login databases, standalone cookie databases, and chat attachment folders. Saving individual articles, importing links and browsing public albums do not scan these caches.

Session values remain in memory and are not written to settings, notes, or progress records. Pasted URLs are stripped of session and tracking parameters before saving. Old settings are cleaned on load. WeChat article hyperlinks in newly saved text and tables are cleaned as well. Existing notes are preserved unless you explicitly retry images, which can update matching image destinations. Articles, images, public links, and progress are written inside the selected vault folder through Obsidian APIs. Import queues and settings live in the plugin directory. Sync services use your existing configuration.

The plugin checks task records, progress and selections before writing. See [upgrading and syncing](#upgrading-and-syncing) for how to handle conflicting changes.

#### Connection retry

After a user-requested directory fetch cannot connect, returning to Obsidian can trigger one cache check and catalog retry within 10 minutes. Cancellation or changed inputs invalidate the pending retry. This state is kept in memory only. The plugin does not automatically open WeChat, send messages, or control the mouse or keyboard.

#### Clipboard and other services

The backup-homepage button **writes** the generated public URL to the clipboard only when clicked. The plugin does not read the clipboard. There are no ads, analytics, telemetry, AI calls, third-party uploads, background downloads, or self-updating dependencies.

The bundled CSS parser resolves error constructors through a static lookup. The build replaces its upstream dynamic-evaluation fallback and fails if that dependency code changes unexpectedly. Dependency copyright and license notices remain included.

### Limitations and troubleshooting

- If a saved article is missing from the Markdown index, check the panel and use **更新索引** when available.
- If the queue is missing or has changed, check the output folder and plugin sync settings. Restore the queue and settings from the same backup or keep a copy of your original links before clearing and reimporting the list.
- “Directory exhausted” means WeChat returned an explicit last page. Deleted, restricted, paid or unlisted articles may be unavailable.
- If no usable session is found, reopen the account homepage inside desktop WeChat and try again. Cache layouts and endpoints may change.
- If WeChat requests verification or limits frequency, the plugin stops. Verify in WeChat or wait before retrying.
- The plugin marks author-restricted articles as unavailable and skips empty pages.
- Failed image downloads retain an allowed remote image link and record the problem. Those remote images require internet access.
- For audio and video posts, the plugin keeps a link to the original page and any text description it can extract. It does not download or transcribe the media.
- Markdown focuses on readability and does not reproduce every WeChat background, font, or layout.

The 0.9.0 automated tests used a simulated Obsidian environment. Earlier releases have separate live test records. This release has not been fully tested on real Windows and macOS clients. This project is independent of WeChat and Obsidian.

### Development

Use Node.js 22 or later.

```sh
npm ci
npm run check
```

Run `npm run benchmark` to exercise 50,000- and 100,000-article directories, list interactions, simulated pagination, conversion, attachment reuse and integrity checks. Run `npm run benchmark:import` for queue writes, appending five items to an existing single-article task and recovery at both sizes. These scripts use an in-memory vault and synthetic HTML. Timings exclude real network and disk latency.

The build writes `dist/wechat-history-archive/` with runtime libraries bundled into `main.js`.

Release tags must exactly match `manifest.json`, such as `0.9.0`, without a `v` prefix. Attach `main.js`, `manifest.json`, and `styles.css` individually for community installation. The ZIP is also supplied for manual installation.

### License and support

This project uses the [MIT License](LICENSE). Project and third-party licenses are included as comments in `main.js`. Manual packages also contain `LICENSE` and `THIRD-PARTY-NOTICES.txt`. See the [changelog](https://github.com/dtta520-cpu/obsidian-wechat-history/blob/HEAD/CHANGELOG.md).

Report problems through [GitHub Issues](https://github.com/dtta520-cpu/obsidian-wechat-history/issues). Do not include session values, raw caches, private article content, or vault configuration in public reports.

# 微信公众号归档 · WeChat Official Account Archive

[中文说明](#中文说明) · [English](#english) · [社区插件页面](https://community.obsidian.md/plugins/wechat-history-archive) · [下载安装包](https://github.com/dtta520-cpu/obsidian-wechat-history/releases)

## 中文说明

在 **Windows / macOS 桌面版 Obsidian** 中，可粘贴一篇或多篇微信公众号文章链接，也可从公众号历史或合集目录中勾选文章。文章生成 Markdown 笔记，图片可下载到本地。

当前版本为 **0.9.0**，详见[更新记录](CHANGELOG.md)。插件独立运行，不需要 AI、wechatDownload、微信读书、MCP 服务，也不需要额外安装 Python、Node.js 或 Docker。

### 主要功能

- **单篇直接保存**：粘贴文章链接即可保存，无需先获取目录，不扫描本机微信缓存。
- **批量导入链接** 从文本、Markdown 或 TXT 中提取文章链接，离线去重、核对本地笔记，确认后按公众号分批保存。
- **范围预览** 保存、重试与补图前核对文章清单，选择仅勾选、当前筛选或整个任务。
- **公众号历史目录**：从任意一篇文章识别公众号，先尝试已有微信连接，连接不可用时再引导打开主页，分页取得当前可访问的历史目录。
- **单个合集目录**：支持微信原生合集 / 专辑链接，保留合集顺序，并在接口提供总数时核对篇数。
- **大目录浏览** 只渲染屏幕附近的文章。可按标题、日期、归档状态和新增范围筛选，在不同页之间保留勾选。
- **检查归档** 离线检查笔记、来源、重复项和本地附件。可单独重建索引或手动补图。
- **日常更新** 可切换本地任务、检查新增、重试失败文章和图片，查看归档统计、下载速度和预计剩余时间。
- **断点恢复** 首次获取中断时保留部分目录。完整刷新中断后保留原目录和索引，进度另存。
- **正文与图片归档**：保存图文、图片短文和音频帖的文字介绍；图片可下载到笔记库，保留次序、比例和显示宽度。
- **保留已有笔记**：同来源笔记不会被覆盖，保留使用者的修改；记录进度、不可访问文章和失败原因。
- **本地阅读与索引**：每篇笔记保留原文链接，提供归档索引；已保存的正文、本地图片和目录可离线阅读。

> “历史目录已遍历”表示接口返回了明确的末页，不代表能够取得公众号曾经发布的所有文章。已删除、受限、付费或未列入目录的内容可能无法获取。

### 使用条件

| 项目 | 要求 |
| --- | --- |
| 系统 | Windows 和 macOS 桌面版；不支持 Linux 和移动端。 |
| Obsidian | 1.8.0 及以上；尚未逐一验证所有版本。 |
| 微信历史目录 | Windows 微信 4.1.6.14 已有实测；Mac 微信 4.2.1 已完成登录后的历史目录分页实测。两者均需本人已登录的微信和可用网页缓存；连接不可用时再按提示打开主页。大批量拉取后若微信提示操作频繁，需等待后继续。 |
| 网络 | 获取新目录、正文和图片需要联网。公开单篇及合集通常不需要登录微信或读取本机缓存。 |

**Mac 安装与验证范围：** 见 [MACOS.md](MACOS.md)。单篇文章、图片和公开合集使用与 Windows 相同的保存流程；历史目录受 Mac 微信缓存权限与格式影响，不把“未连接”解释为“没有文章”。

### 安装

#### 方式一：通过社区目录安装

1. 打开 [Obsidian 社区插件页面](https://community.obsidian.md/plugins/wechat-history-archive)，点击 **Add to Obsidian**。
2. 在 Obsidian 中允许使用社区插件，安装并启用 **WeChat Official Account Archive**。
3. 点击左侧工具栏的绿色归档图标，打开“微信公众号归档”面板。

也可以在“设置 → 第三方插件”的社区目录中搜索插件英文名称。每个新版本需要单独完成社区检查，目录中的可安装版本可能晚于 GitHub。

#### 方式二：手动安装或更新

1. 在 [GitHub Releases](https://github.com/dtta520-cpu/obsidian-wechat-history/releases) 下载 `wechat-history-archive-版本号.zip`。
2. 解压，将其中的 `wechat-history-archive` 文件夹放到笔记库的 `.obsidian/plugins/` 下。
3. 确认该文件夹内直接包含 `main.js`、`manifest.json` 和 `styles.css`。
4. 重新打开 Obsidian，在“设置 → 第三方插件”中启用 **WeChat Official Account Archive**。

也可从 Release 单独下载上述三个文件。若笔记库自定义了配置目录，请使用该目录下的 `plugins` 文件夹。GitHub 自动生成的 “Source code” 压缩包是开发源码，不能直接安装。

**升级时保留 `data.json`、`import-*.json`、归档记录、笔记和附件。** 插件 ID 和保存目录不变。多台设备请使用同一版本，等待同步完成再继续。0.8.0 及更早版本无法读取新版的大型导入队列和单篇增量记录。

### 使用

#### 只保存一篇文章

1. 打开“微信公众号归档”面板，粘贴这篇文章的链接。
2. 点击 **保存单篇文章**，等待正文和图片保存。
3. 点击 **打开刚保存文章** 查看笔记。

单篇保存不获取公众号或合集目录，也不扫描微信缓存。公开文章通常无需登录；遇到微信验证、作者限制或删除页面时会停止并提示。图片是否下载遵循插件的“下载图片”设置。

每个公众号的单篇记录保存在同一文件夹下的 `单篇归档记录.json` 和 `单篇归档索引.md` 中，与历史及合集索引独立。页面提供统一文章标识时，短链接与长链接会识别为同一篇；已有同来源笔记会保留，后续批量归档也会复用。

#### 批量导入链接

1. 点击 **批量导入链接**，手动粘贴文本或选择 UTF-8 的 TXT、Markdown 文件。单次最多 32 MiB。
2. 点击 **离线解析**。插件只在本地提取微信文章链接、清除会话参数、合并重复项，核对已有记录和笔记。无法离线识别的短链接会标为“待识别”，确认前不会访问微信。
3. 取消勾选不需要的链接，核对总数和本批上限，再点击 **确认归档**。结果按公众号写入各自的单篇归档。此流程不读取微信缓存，也不拉取历史目录。只有网页提供统一标识时才能识别不同形式的同一篇文章。
4. 每批开始前会再核对本批文章的本地笔记。已能确认归档的文章直接跳过，跳过后不从下一批补入其他链接。下一批仍需手动确认。
5. 重启后点击 **继续上次导入** 核对未完成项。未能识别公众号的短链接也保留在列表中，需再次确认才会请求。其他失败链接可重新粘贴核对。**清除待导入列表** 不会删除笔记、附件或任务记录。

确认后，小列表保存在插件设置中。达到 500 条或链接列表的 JSON 超过 32 KiB 时，插件将清理后的公开链接单独写入插件目录的 `import-*.json`，设置中仅保留文件标识、校验值、保存目录和进度。普通续批只推进位置，队列文件中可能仍包含已完成的链接。全部完成、替换或清除时，插件只移除通过校验的旧队列文件。旧版大列表在加载时自动迁移。若队列缺失或被改动，请先核对同步及备份。

#### 保存一个公众号的历史文章

1. 登录电脑微信。Mac 需使用微信 4.x，并允许 Obsidian 读取微信网页缓存。
2. 点击 Obsidian 左侧绿色归档图标，或右下角的 **微信公众号归档** 按钮。也可以在命令面板搜索插件英文名称。
3. 粘贴目标公众号任意一篇文章的链接，例如 `https://mp.weixin.qq.com/s/...`。
4. 直接点击 **获取文章目录**。插件先尝试已有微信连接；连接有效时直接读取目录，无需预先复制主页链接。
5. 只有提示未连接时，才在电脑微信内找到该公众号并打开可向下翻动的历史文章页，也可尝试从文章顶部的公众号名称进入。向下翻动几屏后返回 Obsidian，插件会自动重试一次。
6. 若仍未连接，点击 **复制备用主页链接**，把链接发到微信文件传输助手，在 **电脑微信内部** 打开，再点击 **重新检测连接**。若微信提示操作频繁，请等待后再打开主页，不要连续重试。
7. 初次获取目录时可以边看边选，点击 **停止拉取并保存所选** 或在本批结束后点击 **保存所选文章**。获取目录只列出文章，不会批量下载正文。已有完整目录时，刷新中的选择要等目录核验结束后才能保存。

自动重试仅属于你刚刚发起的目录请求，有效期为 10 分钟，不轮询缓存。可点击 **取消等待**；更换链接、保存文件夹或发起单篇保存也会取消等待。验证、频率限制、系统权限错误及已开始分页后的错误不会自动重试。等待连接不会覆盖已有目录或索引。

本次优化不等于自动打开微信内置浏览器。首次使用或连接过期时，仍可能需要在微信内打开主页；普通公众号入口是否产生兼容缓存取决于微信版本，备用主页链接仍保留。

列表只渲染视口附近的行。聚焦复选框后可用方向键、Page Up / Page Down、Home / End 移动，用空格切换勾选。**全选当前结果** 作用于全部匹配项，包括屏幕之外的文章。**勾选当前未保存** 会跳过访问受限和文件冲突项。**清空全部勾选** 也会清除筛选范围外的选择。

点击 **停止拉取并保存所选** 并确认预览后，插件会等当前请求结束，再保留目录并处理本批确认的文章。再次点击 **停止** 可取消这次等待中的保存。遇到验证、频率限制或其他拉取错误时，也会取消等待中的保存并提示原因。

#### 切换任务和检查新增

1. 在 **本地任务** 中选择公众号的历史目录、合集或单篇归档记录。**刷新列表** 只查看当前保存文件夹下各公众号的归档记录，切换时会恢复未完成的勾选。两项操作都无需联网。
2. 已拉完的公众号历史目录可以点击 **检查新增**。插件从最新一页开始，遇到整页已知文章或末页就停止，将新条目加入原目录。中断或遇到无法核实的条目时保留原目录。若要核对较早的变动，请用 **完整刷新**。
3. **只看新增** 保留历次检查及完整刷新发现、仍待归档的文章，重启或再次检查新增为零时仍可查看。仅看上一次增量检查的结果时，在状态菜单选择 **本次新增**。可组合标题、状态和日期筛选。点击统计数字也能切换状态。日期按北京时间计算，包含起止当天，也可以只填一端。设定日期后会隐藏发布日期未知的条目。
4. 新增文章默认不勾选。点 **保存所选文章** 核对本批清单。**仅勾选** 包括筛选外的勾选项，**当前筛选** 覆盖所有匹配项，**整个任务** 覆盖当前目录。只有点确认才会启动本批。

#### 分批处理与微信限制

- 每批默认 **10 篇**，可选择 **5、10 或 30 篇**。每次操作最多读取 **20 页目录**、请求 **30 篇正文** 或发起 **150 次图片请求**。已有同来源笔记和可复用的附件不占下载额度。文章及目录请求串行发送，间隔至少 5 秒。图片串行请求，间隔至少 600 毫秒。
- 达到上限会暂停，请稍后手动继续。经核对的正文先保存，随后处理图片。图片超过预算时，点击 **补齐图片** 继续未处理部分，已完成的正文和图片会复用。检查新增达到上限且仍无法核实旧目录时，保留旧目录，改用分批完整刷新。
- 收到验证页或限流信号时立即停止整批操作。按微信提示完成验证。限流后插件至少暂停 15 分钟，服务器要求更长时按其时间等待。暂停时间保存在设置中，重启后仍有效。倒计时期间联网按钮停用，仍可查看笔记、离线解析链接和检查归档。到期后手动继续。
- 这些上限用于减少请求，无法保证微信不会触发风控。日常先用 **检查新增**，大目录先筛选再勾选，避免连续发起批量任务。

#### 检查归档与补图

1. 点击 **检查归档**，离线读取当前公众号文件夹及其普通子目录内的 Markdown 笔记，用 YAML 中的 `article_id` 核对任务中的文章。可以识别去掉文件名指纹的改名笔记。请保留此属性。可在列表中直接打开已匹配的笔记，或点击 **查看副本** 逐份核对。其他公众号目录、隐藏目录和附件文件夹不参与匹配。
2. 选择 **完整性异常**、**笔记缺失**、**重复笔记** 或 **待补图** 查看对应文章。检查覆盖插件生成的指纹附件引用，按文件统计缺失数量，单独列出受影响的文章数。**疑似空正文** 和 **图片异常** 只作提示。图片检查核对受支持格式的文件头，无法发现所有损坏。**检查归档** 每次都重新核对笔记和附件是否存在。在同一会话中，未变化的图片可以复用上次检查结果。若刚恢复备份、同步后有疑问或图片内容可能在相同时间戳下被替换，请点击 **完整检查** 重新核对图片文件头。两种检查均离线、只读。
3. 检查本身只读。点击 **预览修复**，确认后才将检查结果写入任务记录并更新索引。所有笔记和附件都会保留。重复或来源冲突的文件请手动核对。缺失笔记可重新勾选保存。
4. 如需联网补图，先开启“下载图片”，再点 **补齐图片**，核对范围和可能需要重读的原文数。缺失本地附件时会读取原文，核对公众号、文章和图片地址指纹后再下载。已有同名附件会复用。插件只更新匹配的图片引用，跳过重复、来源冲突或补图期间被编辑的笔记。
5. 0.6.0 起会记录下载失败的图片指纹。更早版本仅针对归档生成的带宽度标记且符合微信域名限制的远程图片重试。主动关闭图片下载时保留的远程图片不会参与补图。

#### 重试失败项和查看进度

**重试失败文章** 和 **补齐图片** 均先预览范围。有勾选时默认仅处理勾选项，未勾选时默认当前筛选。当前范围没有可处理项时，可切换范围再确认。文章重试跳过作者限制和来源冲突项。已尝试但保存失败或受限的文章会退出本批勾选，来源冲突项仍保留勾选，便于手动核对。网络中断或达到上限后，用 **保存所选文章** 继续处理剩余勾选。

面板和索引展示当前任务的文章状态、待补图篇数及记录的本地图片数。新版会按文件去重，旧记录可通过检查归档更新统计。平均下载速度按实际下载量计算，剩余时间按已处理篇数估算，可能随网速和单篇图片数量变化。

#### 只保存某个合集的文章

在同一输入框粘贴微信原生合集链接（路径为 `/mp/appmsgalbum`，包含 `__biz` 和 `album_id`），点击 **获取文章目录**，即可边拉取边勾选；停止后同样保留已取得的部分合集目录。

公开合集通常无需先打开微信主页或扫描本机缓存。插件会自动翻页；中途失败、重复页或篇数不符不会被标记为完整目录。微信要求验证或拒绝访问时，插件会提示并停止。

每个合集有独立的索引和进度文件，不覆盖公众号历史索引；相同文章共用笔记和附件。当前不自动解析公众号自定义菜单、第三方专题页或后台分组。

#### 中断、继续与刷新

- 首次获取目录时点击 **停止**，会保留已取得的部分目录和勾选。部分目录仍可用来保存所选文章。保存正文不会补全目录。
- 已有完整目录时，新数据会暂存在独立进度文件中。只有核验通过才替换原目录。停止、限流、验证或核验失败时可继续使用原目录和索引。
- 点击 **继续刷新** 时，历史目录会核对首页和上批最后一页，复核页计入 20 页上限。边界变化或旧断点缺少证据时，保留原目录和勾选，请点击 **从头刷新**。边界校验无法发现两个锚点之间的所有改动。合集续读会重新核对首页和可用的总篇数，发现变化时请从头刷新。
- 目录和处理进度分批写入，暂停、出错或完成时再次保存。重启后可离线恢复最近的进度和未完成的选择。意外退出时，最后一次写入之后的目录页可能需要重新读取。
- 刷新同一目录时，已勾选但尚未保存的文章会随分页按文章标识恢复。面板中的“等待目录匹配”指尚未重新出现的旧勾选。点击 **清空全部勾选** 也会取消这些待匹配项。
- 批量保存前先记录所选范围，再分批更新进度。停止、出错或完成时保存最新进度。意外退出后，插件会核对笔记中的 `article_id`，跳过已经保存的文章。
- 已有同来源笔记及使用者修改会保留。文件来源冲突时，插件保留原文件并继续处理下一篇。仅下载本批预览中确认的文章。

### 文件保存在哪里

默认保存到当前笔记库的 `公众号归档` 文件夹，可在插件设置中修改，也可关闭图片下载。

```text
公众号归档/
└─ 公众号名称/
   ├─ 公众号归档索引.md
   ├─ 归档记录.json
   ├─ 归档记录.勾选.json（大目录按需生成）
   ├─ 归档记录.进度.json（进度变更和最近一次无新增检查）
   ├─ 归档记录.刷新中.json（临时进度）
   ├─ 日期 文章标题 [文章标识].md
   └─ 附件/
```

**索引批注保护** 请在自动区域外的“我的批注”下写笔记。插件只更新经过校验的自动区域，遇到区域内部修改或其他文件占用索引路径时保留原文件。旧版索引能从原记录核实时才会迁移。迁移和手动更新已有索引时，内容有变化会先在同目录保存一份带时间戳的 .bak 备份。遇到冲突，请先将原文件另存并移开，再检查归档、预览修复。

**大目录写入** 500 篇起，勾选和刷新中的勾选使用各自的小文件。任务已有 5,000 篇时，批量保存、补图、单篇追加和多链接导入优先写入变更记录。单篇归档的 `单篇归档记录.进度.json` 包含尚未合并的新文章，备份时请一并保留。累计变更达到阈值或单篇增量超过 96 KiB 时会合并到主记录。面板显示最新状态，Markdown 索引保留上次快照。按 **更新索引** 并确认即可同步链接。检查新增为零时不重写主目录或索引。请保留并一起同步同一任务下的全部记录文件。合集和单篇记录各有对应的文件名。已下载的图片支持离线阅读；下载失败而保留的远程图片仍需要网络。

### 常见问题与限制

| 提示或现象 | 说明或处理方式 |
| --- | --- |
| 未连接到可用的微信页面 | 在电脑微信内重新打开目标公众号主页，翻动几屏后再获取目录。 |
| 没有找到支持的网页缓存 | 确认使用 Windows 微信或 Mac 微信 4.x；微信版本变化可能导致缓存布局不兼容。 |
| 微信要求验证或访问频率受限 | 在微信中完成验证，或暂停一段时间再试；已保存的文章会保留。 |
| 作者隐私设置限制、文章删除或其他访问限制 | 记录不可访问状态，不把空白页面保存为成功笔记。插件不绕过这些限制。 |
| 图片下载失败 | 保留允许的远程图片链接，并在记录中写明原因；远程图片不能离线显示。 |
| 排版与原网页不同 | Markdown 以阅读为主，改善空白、强调、表格及图片布局，但不完全复刻微信模板的背景、字体和定位效果。 |
| 音频或视频没有下载 | 保留原文入口和可提取的文字介绍，不下载音视频本体，也不生成转写。 |

0.9.0 使用合成数据进行 5 万篇和 10 万篇离线测试及模拟 Obsidian 面板验证，未对真实微信账号执行批量测试。此前版本的实机记录见 Mac 安装说明。尚未完成真实 Obsidian 界面的全面自动化验收，也未覆盖所有公众号样式。微信网页接口及缓存格式可能变化。

### 隐私、账号与网络

**账号与费用。** 获取整个公众号的历史目录需要本人已登录的电脑微信；公开单篇及合集通常不需要。插件不要求单独注册账号、API 密钥、订阅或付费服务。

**网络请求。** 识别公众号、获取目录、检查新增、保存文章和主动补图会通过 HTTPS 访问下列域名。

- `mp.weixin.qq.com`：文章、账号信息、公众号历史目录及合集目录。
- `qpic.cn`、`qlogo.cn`、`res.wx.qq.com` 及其子域名：文章图片。

微信页面会话参数只发送至 `mp.weixin.qq.com`，重定向地址会经过校验。

**笔记库外文件。** 公众号历史目录功能会只读检查以下位置的微信网页缓存，匹配使用者已经打开的目标公众号页面。单篇文章和公开合集不扫描这些缓存。

```text
%APPDATA%\Tencent\xwechat\radium\web
%APPDATA%\Tencent\xwechat\radium\cache
%APPDATA%\Tencent\WeChat\XPlugin\Plugins\Radium
%APPDATA%\Tencent\WeChat\XPlugin\Plugins\XWeb
%APPDATA%\Tencent\WeChat\Cache
```

Mac 微信 4.x 的实验适配仅检查：

```text
~/Library/Containers/com.tencent.xinWeChat/Data/Documents/app_data/radium/web
~/Library/Containers/com.tencent.xinWeChat/Data/Documents/app_data/radium/cache
```

Mac 读取 Chromium Simple Cache v5 的 URL key，不扫描响应正文；不兼容的格式和权限不足会提示并停止。

插件不会修改上述目录；跳过聊天数据库、登录数据库、独立 Cookie 数据库和聊天附件目录。会话参数只在内存中使用，不写入设置、笔记或进度文件。粘贴链接在保存设置前会去除会话及追踪参数，旧配置在启动时也会清理。新归档的正文和表格中的微信文章超链接也会清理这些参数。普通保存会保留已有笔记。主动点击“补齐图片”时，插件会下载匹配的附件，并在必要时修正对应的图片引用。

**本地保存与同步** 文章、图片、公共来源链接、索引和进度通过 Obsidian 接口写入所选的笔记库文件夹。插件设置和待导入队列保存在插件目录。同步范围取决于笔记库的配置。

写入前会核对已载入的任务记录、进度和勾选。发现其他设备已更新本地记录时，插件会停止写入。等待同步完成，点击 **重新载入任务** 并核对勾选后再操作。重新载入会放弃面板中未写入的变更。若上次修复中断，请重新检查归档并确认修复。设备离线时无法知道另一端尚未同步的改动，请避免同时编辑同一任务。

**连接重试。** 使用者主动获取历史目录但未连接时，返回 Obsidian 可触发一次缓存检查和目录重试；等待超过 10 分钟、取消或更换来源后不再自动重试。连接提示只保存在内存中，不自动打开微信、发送消息或操作鼠标键盘。

**剪贴板与其他服务。** 只有点击复制按钮时，插件才把生成的公开链接写入剪贴板，不读取剪贴板。没有广告、遥测、分析服务、AI 调用、第三方上传或后台下载，也不会自行更新依赖库。

本项目独立开发，不是微信或 Obsidian 官方产品。仓库和发布包不包含使用者的微信缓存、会话参数、归档文章或笔记库配置。

### 开发与许可证

仅开发者需要 Node.js 22 或以上版本：

```sh
npm ci
npm run check
```

另可运行 `npm run benchmark`，分别用本地生成的 5 万和 10 万篇文章测试列表、筛选、勾选写入、模拟分页、正文转换、图片复用和完整性检查。`npm run benchmark:import` 可单独检查同等规模的待导入队列和单篇归档，每次确认 5 条，统计写入量并验证重启恢复。两组测试均使用内存笔记库，不含真实网络和磁盘延迟。

构建产物位于 `dist/wechat-history-archive/`；运行所需第三方库已打包到 `main.js`，最终用户不需要开发环境。测试使用虚构会话和本地样例，不连接实际微信账号。构建会将 CSS 解析依赖中的动态错误类型查找替换为静态映射，保留依赖许可，并在上游代码变化时停止构建。

发布标签必须与 `manifest.json` 的版本完全一致，例如 `0.9.0`，不加 `v` 前缀。社区安装要求 Release 单独附上 `main.js`、`manifest.json` 和 `styles.css`。

采用 [MIT 许可证](LICENSE)。项目及第三方许可全文包含在 `main.js` 的注释中；手动安装包还附带 `LICENSE` 和 `THIRD-PARTY-NOTICES.txt`。更新记录见 [CHANGELOG.md](CHANGELOG.md)。

问题反馈请使用 [GitHub Issues](https://github.com/dtta520-cpu/obsidian-wechat-history/issues)。请勿在公开反馈中附上会话参数、原始缓存、私人文章内容或笔记库配置。

---

## English

Save individual or selected WeChat Official Account (微信公众号) articles as Markdown notes with local images in **Obsidian on Windows or macOS**. Save one article directly, or fetch an account's currently accessible history or a native WeChat album and choose which articles to save.

The current version is **0.9.0**. See the [changelog](CHANGELOG.md) for details. The plugin runs inside Obsidian. End users do not need Python, Node.js, Docker, AI, an MCP server, wechatDownload, or WeChat Read.

### Features

- Save one article directly without fetching a directory or scanning WeChat caches.
- Fetch available account history or one native album, with pagination and completeness checks.
- Choose articles while pages arrive. New entries remain unchecked and earlier selections are retained.
- Keep partial catalogs and unfinished selections after stopping, errors, or restarting the plugin.
- Switch local tasks and browse a virtual list filtered by title, publication date, status and pending additions.
- Check note identities, duplicates and missing image files offline. Rebuild the index or repair images on demand.
- Retry failed saves or images and track progress, speed and estimated time remaining.
- Save text and local images, preserving image order, proportions, and display widths.
- Improve Markdown spacing, emphasis, tables, and decorative image sizing.
- Preserve existing notes and user edits, record unavailable articles, and resume unfinished selections.
- Keep local indexes and original public URLs. Albums have separate indexes and share notes for the same article.

### Requirements

- Windows or macOS desktop Obsidian. The manifest specifies version 1.8.0 or later; not every version has been tested. Mobile and Linux are not supported.
- A logged-in desktop WeChat client for full-account history. Windows WeChat **4.1.6.14** has prior validation. Mac WeChat **4.2.1** has live history pagination after the account homepage is opened. If WeChat later reports too many requests, wait and continue from the saved partial directory.
- Internet access for new directories, articles, and images. Saved notes, local images, and local directories can be read offline.

### Installation

#### Community directory

Open the [community plugin page](https://community.obsidian.md/plugins/wechat-history-archive), click **Add to Obsidian**, then install and enable **WeChat Official Account Archive**. You can also search for that name under **Settings → Community plugins**. Each release is checked separately; the installable directory version may lag behind GitHub.

#### Manual installation or upgrade

1. Download the installation ZIP from [GitHub Releases](https://github.com/dtta520-cpu/obsidian-wechat-history/releases).
2. Extract it and copy the `wechat-history-archive` folder into your vault's plugin directory. The default location is `.obsidian/plugins/`.
3. Confirm that the folder directly contains `main.js`, `manifest.json`, and `styles.css`.
4. Restart Obsidian, open **Settings → Community plugins**, and enable **WeChat Official Account Archive**.

You can also download those three files separately from the release. GitHub's source-code archives need to be built before installation. Preserve `data.json`, `import-*.json`, task records, notes and attachments when upgrading. Keep all devices on the same version. Version 0.8.0 and earlier cannot read the new large queues or incremental single-article records. If your vault uses a custom configuration directory, use its `plugins` subdirectory.

Version 0.3.4 updates the display name from WeChat History Archive; the plugin ID, settings format, and storage paths remain unchanged.

### Usage

The plugin interface is currently in Chinese. The steps below identify each button.

#### Save one article

Paste the article URL and click **保存单篇文章** (save this article). After saving, click **打开刚保存文章** (open saved article). The image-download setting also applies to single articles.

This path does not enumerate history or scan WeChat caches. Public articles usually need no login. Verification, deleted pages, and author restrictions are reported without bypassing access controls.

Single saves have their own `单篇归档记录.json` and `单篇归档索引.md` inside the account folder; they do not replace history or album indexes. When the page exposes a stable article ID, short and long links reuse the same note, including during later batch saves. Existing notes and user edits are preserved.

#### Import links from text or a file

Open **批量导入链接**. Paste text or select a UTF-8 TXT or Markdown file up to 32 MiB. **离线解析** extracts public article URLs, strips session fields, deduplicates entries and checks local records. Unresolved short URLs are labelled separately. The preview uses no network requests.

Review the checked links across all pages, choose a batch size and confirm. Articles go into each account’s single-article task. This workflow skips history and WeChat cache discovery. Different URLs can resolve to the same article only when the page or a local record provides its identity. Before each batch the plugin checks local notes for the confirmed items again. Skipped items leave their slots empty. Use **继续上次导入** to review unfinished links, including short links whose account could not be identified. Confirm manually to continue. **清除待导入列表** clears only the queue.

Small queues stay in the settings. At 500 links or above 32 KiB of serialized URLs, sanitized public links go into an `import-*.json` file in the plugin directory. Settings retain the file reference, checksum, destination and cursor. The file can include completed URLs until the queue is finished, replaced or cleared. The plugin removes only a verified queue file. Large legacy queues migrate on load.

#### Archive account history

1. Sign in to your own desktop WeChat account. Mac WeChat 4.x history needs a readable web cache after the account homepage is opened.
2. Click the green archive icon in Obsidian's left ribbon or the **微信公众号归档** status-bar button. You can also search for **WeChat Official Account Archive** in the command palette.
3. Paste a public article URL from the target account, such as an `https://mp.weixin.qq.com/s/...` URL.
4. Click **获取文章目录** (fetch directory) directly. The plugin first tries existing WeChat context; a working session needs no preliminary homepage copy.
5. Only if connection guidance appears, open that account's scrollable history page inside desktop WeChat. The account name at the top of an article is another possible entry point. Scroll down, then return to Obsidian for one automatic retry.
6. If it still cannot connect, click **复制备用主页链接** (copy backup homepage), send it to WeChat's File Transfer Assistant, open it inside desktop WeChat, then click **重新检测连接** (retry connection). If WeChat says the requests are too frequent, wait before opening the homepage again.
7. Pages appear as they arrive, and you can search and select immediately. Click **停止拉取并保存所选** (stop fetching and save selected), or wait for the directory to finish and click **保存所选文章** (save selected). Fetching the directory does not save article bodies.

The automatic retry expires after 10 minutes and never polls caches. **取消等待** (cancel waiting), changing the source or output folder, or starting a single save cancels the pending retry. Verification, rate limits, system permission errors, and failures after pagination begins are not retried automatically. Waiting for context preserves the existing directory and index.

This does not automatically open WeChat's internal browser. A first visit or expired context may still require opening the homepage in WeChat. Whether normal account navigation produces compatible cache data depends on the WeChat version; the backup link remains available.

The virtual list renders the rows near the viewport. Focus a checkbox to move with the arrow keys, Home, End, Page Up and Page Down. Space toggles the selection. **全选当前结果** selects every match including off-screen entries. **勾选当前未保存** selects unsaved matches except restricted or conflicting entries. **清空全部勾选** clears the entire selection. Filtering retains checked entries and new articles start unchecked.

#### Return to a task and check for updates

Use **本地任务** to switch between account histories, albums and single-article records. **刷新列表** scans the account folders directly under the configured output folder. Both actions work offline.

After a history reaches the last page, use **检查新增** to check the latest pages. The check stops at a page of known articles or the end of the list. It keeps the old catalog if interrupted or unable to verify entries. Use **只看新增** to keep unsaved additions visible across checks, full refreshes and restarts. Choose **本次新增** in the status menu for just the latest incremental check. Use **完整刷新** to check for older changes.

Combine title, status, pending additions and either or both date limits. Click a counter to filter by status. Dates include both endpoints in Beijing time (UTC+8). Entries without a date are excluded when a date limit is set. The preview includes hidden choices in **仅勾选** (checked only). You can also select **当前筛选** (all matching rows) or **整个任务** (the entire task). Confirm the displayed batch before it runs.

#### Batches and WeChat limits

Batches default to **10 articles**. Choose **5, 10 or 30** in the preview. Each action is limited to **20 directory pages**, **30 article bodies** and **150 image requests**. The plugin saves a verified body before processing images. Use **补齐图片** to resume pending images after a pause. Requests run in sequence with at least five seconds between page or article requests and 600 ms between image requests. Existing notes and reusable image files do not consume download quotas. Resume manually after a pause. If a recent check reaches the page cap before confirming the overlap, use a full refresh in batches.

Verification or a rate limit stops the whole batch. Complete any verification in WeChat. For rate limits the plugin saves a pause of at least 15 minutes across restarts and respects longer server retry times. The countdown disables network actions while local checks and link parsing remain available. Resume manually when the timer expires. These safeguards reduce requests. WeChat can still apply its own restrictions.

#### Check archive integrity

**检查归档** reads Markdown notes in the account folder and its regular subfolders, checks the YAML `article_id` and verifies local image references using the plugin's filename format. It identifies renamed notes even without the original filename suffix. Keep the YAML ID and the note in the same account folder. The check reports missing notes, duplicates, source conflicts, unreadable files and missing attachments. It flags potentially empty bodies and suspect or unreadable image headers for review. Each check reads the notes and verifies attachment presence. In the same session **检查归档** can reuse header results for unchanged images. Use **完整检查** after restoring a backup or if file timestamps might be misleading. It reads the image headers again. Header checks cannot catch all damage. Use **打开** to open a verified note or **查看副本** to inspect copies individually.

Use the status filter to review issues. Checking is offline and read-only. Select **预览修复** and confirm to write the task record and update the generated index. This leaves notes and attachments untouched. Review duplicate notes and conflicts manually. Missing notes can be selected and saved again.

#### Retry and track progress

Retries default to checked items when any are selected and to filtered results otherwise. Review the scope and confirm the batch. **重试失败文章** retries recorded failures, skipping restricted articles and file conflicts. A completed failure or restricted response clears that selection. File conflicts and unfinished work stay checked. With image downloads enabled, **补齐图片** can fetch the source article to match a missing attachment by its URL fingerprint. It verifies the article ID, reuses available images and only changes matching image destinations. Duplicate notes and concurrent edits cause a skip. For older records without per-image identifiers, recovery uses the archive's sized Markdown image format and allowed hosts. Intentional remote-only saves are excluded.

The panel and index show counts for this task. Image counts use the distinct filenames recorded for a task. Run the offline check to refresh older counts. Batch saves and image retries show average downloads per minute and estimate the remaining time from processed notes, including skipped notes. Network conditions and image sizes can change the estimate.

During initial discovery confirming **停止拉取并保存所选** stops pagination after the current request, retains its entries and saves the confirmed batch. Press **停止** again to cancel the queued save. Verification, rate limits or other fetch errors also cancel it.

A first scan keeps partial results available after a stop. A full refresh stages new data separately until the result is verified. Existing directories and indexes stay available if that refresh stops or fails. New selections made during a staged refresh can be saved once the refresh completes. Use **继续刷新** to resume from a valid checkpoint or **从头刷新** to start over. History continuation checks the first and last saved page within the same 20-page budget. An unverifiable or shifted boundary keeps the old snapshot and selections. Changes away from those boundaries may require a full refresh. Album continuation rechecks the first entry and reported count when available. Directory progress is written in batches and on pause, error or completion. After a crash the last few pages may need to be read again.

Unfinished selections are restored by article ID as pages arrive. **清空全部勾选** also clears selections still waiting for a matching page. Bulk saves record the selection before downloading, batch progress writes, and flush on stop, error, or completion. After an unexpected exit, the plugin checks the `article_id` in each note to avoid downloading it again. If a file belongs to a different article, the plugin keeps the file and moves to the next article.

#### Archive one album

Paste a native WeChat album URL containing `/mp/appmsgalbum`, `__biz`, and `album_id`, fetch its directory, and select articles while pages arrive. Stopping retains a selectable partial album catalog. Public albums normally work without a WeChat login or cache scan. If WeChat requests verification or denies access, the plugin stops and reports the condition.

Pagination preserves album order and checks the reported count when available. Incomplete, repeated, or inconsistent pages are not marked complete. Each album has its own index and progress record. Custom menus, third-party topic pages, and unpublished backend groups are not supported.

#### Storage and settings

The default vault-relative folder is `公众号归档`. Each account has a subfolder containing its index, progress JSON, notes, and an `附件` image folder. Catalogs with at least 500 articles use a companion `.勾选.json` file for selection changes. A `.刷新中.json` file holds a staged refresh. Keep these and the companion .进度.json file with the task record when backing up or syncing. With 5,000 or more articles, batch saves, image repairs and single-article or link imports write incremental changes. Keep `单篇归档记录.进度.json` with its base record. It can contain new articles. The plugin periodically merges progress into the base, including when single-article changes exceed 96 KiB. The panel remains current. Confirm **更新索引** to update the Markdown snapshot on demand. An empty incremental check leaves the main record and index unchanged.

Write personal annotations outside the generated block, for example under **我的批注**. The plugin verifies the generated section before replacement and preserves conflicting files. Migration verifies legacy output against the saved task. Migration and manual rebuilds back up changed indexes with a timestamped .bak filename in the same folder. If the plugin reports a conflict, move your edited copy to a safe location before checking the archive and rebuilding the index.

Settings let you change the output folder or disable image downloads. Changing the source or folder requires fetching a new directory.

### Privacy, network, and filesystem disclosures

#### Accounts and payments

Full-account history requires the user's own logged-in desktop WeChat client. Public individual articles and albums usually do not. There is no separate plugin account, API key, subscription, or payment. Verification requested by WeChat must be completed in WeChat.

#### Network requests

Identifying accounts, fetching directories, checking updates, saving articles and repairing images use HTTPS connections to the following hosts.

- `mp.weixin.qq.com` for article pages, account information, history, and album directories.
- `qpic.cn`, `qlogo.cn`, `res.wx.qq.com`, and their subdomains for article images.

WeChat session parameters are sent only to `mp.weixin.qq.com`. Redirect destinations are validated. Node HTTPS is used on desktop to enforce redirect boundaries, timeouts, and response-size limits without weakening TLS.

#### Files outside the vault

Full-account discovery uses Node filesystem APIs to **read** existing WeChat web caches outside the vault. Supported cache directories are under:

```text
%APPDATA%\Tencent\xwechat\radium\web
%APPDATA%\Tencent\xwechat\radium\cache
%APPDATA%\Tencent\WeChat\XPlugin\Plugins\Radium
%APPDATA%\Tencent\WeChat\XPlugin\Plugins\XWeb
%APPDATA%\Tencent\WeChat\Cache
```

Experimental Mac WeChat 4.x discovery only checks:

```text
~/Library/Containers/com.tencent.xinWeChat/Data/Documents/app_data/radium/web
~/Library/Containers/com.tencent.xinWeChat/Data/Documents/app_data/radium/cache
```

On Mac, only Chromium Simple Cache v5 URL keys are read, not response bodies. Unsupported formats and permission failures stop history discovery with an explanation. See [MACOS.md](MACOS.md) for validation limits.

This reuses the session of an account page the user has already opened. The plugin does not modify these directories. It skips chat databases, login databases, standalone cookie databases, and chat attachment folders. Single-article saving and public-album discovery do not scan these caches.

Session values remain in memory and are not written to settings, notes, or progress records. Pasted URLs are stripped of session and tracking parameters before saving. Old settings are cleaned on load. WeChat article hyperlinks in newly saved text and tables are cleaned as well. Existing notes are preserved unless you explicitly retry images, which can update matching image destinations. Articles, images, public links, and progress are written inside the selected vault folder through Obsidian APIs. Import queues and settings live in the plugin directory. Sync services use your existing configuration.

The plugin checks for changes to task records, progress and selections before writing. If another device has updated these files, wait for sync to finish, select **重新载入任务** and review your selection. Reloading discards unsaved panel changes. After an interrupted manual repair, check the archive again and confirm the repair. Avoid simultaneous edits on multiple devices. Changes that have not synced yet are invisible to the local client.

#### Connection retry

After a user-requested directory fetch cannot connect, returning to Obsidian can trigger one cache check and catalog retry within 10 minutes. Cancellation or changed inputs invalidate the pending retry. This state is kept in memory only. The plugin does not automatically open WeChat, send messages, or control the mouse or keyboard.

#### Clipboard and other services

The backup-homepage button **writes** the generated public URL to the clipboard only when clicked. The plugin does not read the clipboard. There are no ads, analytics, telemetry, AI calls, third-party uploads, background downloads, or self-updating dependencies.

The bundled CSS parser resolves error constructors through a static lookup. The build replaces its upstream dynamic-evaluation fallback and fails if that dependency code changes unexpectedly. Dependency copyright and license notices remain included.

### Limitations and troubleshooting

- “Directory exhausted” means an explicit final page was returned, not that every article ever published is available. Deleted, restricted, paid, or unlisted content may be unavailable.
- If no usable session is found, reopen the account homepage inside desktop WeChat and try again. Cache layouts and endpoints may change.
- If WeChat requests verification or limits frequency, the plugin stops. Verify in WeChat or wait before retrying.
- Author-restricted articles are recorded as unavailable, not saved as empty successful notes.
- Failed image downloads retain an allowed remote image link and record the problem. Those remote images require internet access.
- Audio, video, and embedded media retain an original-page link; media downloads and transcription are not supported.
- Markdown focuses on readability and does not reproduce every WeChat background, font, or layout.

Version 0.9.0 uses synthetic offline data for 50,000- and 100,000-article tests and a simulated Obsidian API. Earlier versions have separate live test records. Full automation against the real Obsidian interface and all account styles has not been completed. This is an independent project, not an official WeChat or Obsidian product.

### Development

Use Node.js 22 or later:

```sh
npm ci
npm run check
```

Run `npm run benchmark` to exercise 50,000- and 100,000-article directories, list interactions, simulated pagination, conversion, attachment reuse and integrity checks. Run `npm run benchmark:import` for queue writes, appending five items to an existing single-article task and recovery at both sizes. These scripts use an in-memory vault and synthetic HTML. Timings exclude real network and disk latency.

The build writes `dist/wechat-history-archive/` with runtime libraries bundled into `main.js`.

Release tags must exactly match `manifest.json`, such as `0.9.0`, without a `v` prefix. Attach `main.js`, `manifest.json`, and `styles.css` individually for community installation. The ZIP is also supplied for manual installation.

### License and support

This project uses the [MIT License](LICENSE). Project and third-party licenses are included as comments in `main.js`; manual packages also contain `LICENSE` and `THIRD-PARTY-NOTICES.txt`. See the [changelog](CHANGELOG.md).

Report problems through [GitHub Issues](https://github.com/dtta520-cpu/obsidian-wechat-history/issues). Do not include session values, raw caches, private article content, or vault configuration in public reports.

# AuraTab Pro vNext+（工业级最终方案书 · 可落地版）
> **Edge/Chromium（Manifest V3）** 原生标签栏治理（Tab Groups）  
> **Tag 驱动策略 + Fast/Slow 双循环（DeepSeek） + 模式化治理 + Ghost Tab 缓冲 + 强保护闸门 + RunLog 可撤销/可恢复 + 多窗口隔离 + 全局音频豁免**  
> UI：**仅 Options/Popup 配置 + RunLog 侧边栏**（不重造完整标签管理侧边栏）

---

## 下载提示
本文件可作为：PRD/技术设计/评审材料/开发任务拆分基线。内容尽量“工程可落地”。

---

## 目录
- [0. 设计目标与约束](#0-设计目标与约束)
- [1. 核心概念与术语](#1-核心概念与术语)
- [2. 整体架构](#2-整体架构)
- [3. 数据模型（IndexedDB Schema）](#3-数据模型indexeddb-schema)
- [4. Tag 体系（多标签、多来源）](#4-tag-体系多标签多来源)
- [5. 特征采集（Content Script）](#5-特征采集content-script)
- [6. 评分公式（TabScore / GroupScore）](#6-评分公式tabscore--groupscore)
- [7. S0 排序：滞回 + 锚点保护 + 原子 Move（性能/防抖）](#7-s0-排序滞回--锚点保护--原子-move性能防抖)
- [8. 语义分组：引力机制（Outlier Eviction）+ 兜底衰减](#8-语义分组引力机制outlier-eviction--兜底衰减)
- [9. 生命周期治理（Fold/Archive/Discard/Close）与 ≤36h 上限](#9-生命周期治理foldarchivediscardclose-与-36h-上限)
- [10. Ghost Tab：Discard→Close 缓冲 + 僵尸唤醒保护](#10-ghost-tabdiscardclose-缓冲--僵尸唤醒保护)
- [11. Safe Gate（安全闸门）最终形态](#11-safe-gate安全闸门最终形态)
- [12. 多窗口隔离 + 跨窗口联动：GlobalAudiblePriority](#12-多窗口隔离--跨窗口联动globalaudiblepriority)
- [13. DeepSeek Slow-Track：输入/输出规范、增量摘要、省 token](#13-deepseek-slow-track输入输出规范增量摘要省-token)
- [14. RunLog 侧边栏：Impact 高亮 + Undo/Restore 恢复序列](#14-runlog-侧边栏impact-高亮--undorestore-恢复序列)
- [15. 自学习与持久化（Tag 权重学习 + 回滚）](#15-自学习与持久化tag-权重学习--回滚)
- [16. 模式与配置（Peace/Conservative/Normal/Aggressive + Override）](#16-模式与配置peaceconservativenormalaggressive--override)
- [17. 调度与预算（破坏性越大越慢）](#17-调度与预算破坏性越大越慢)
- [18. 失败降级与异常处理清单](#18-失败降级与异常处理清单)
- [19. 实施路线图（按风险递增）](#19-实施路线图按风险递增)
- [附录 A：PolicyEngine 伪代码（可直接开工）](#附录-a-policyengine-伪代码可直接开工)
- [附录 B：原子 Move 算法细节](#附录-b-原子-move-算法细节)
- [附录 C：LLM Prompt 模板（结构化 JSON）](#附录-c-llm-prompt-模板结构化-json)
- [附录 D：默认常量与推荐参数](#附录-d-默认常量与推荐参数)

---

## 0. 设计目标与约束

### 0.1 目标（用户可感知）
1. **组间排序**：最有用的原生 Tab Group 始终在最前，并且**不闪烁**（滞回 + 防抖）。  
2. **组内排序**：组内 Tab 排序，把“正在听/正在输入/AI 活跃”的 Tab 置顶。  
3. **自动收拢/清理闭环**：Fold（折叠）→ Archive（归档）→ Discard（冻结）→ Close（关闭），并且**全部可撤销/可恢复**。  
4. **更细粒度理解**：不仅区分 search/doc/video/social，还要细分：学习视频/高价值娱乐/低价值娱乐、论坛/新闻等。  
5. **快慢双路**：Fast-Track 保证实时性；Slow-Track（DeepSeek）增强“理解与参数”，不阻塞 UI。  
6. **模式化治理**：Peace/Conservative/Normal/Aggressive 四档，且支持用户 override。  
7. **自动关闭上限**：任何自动 Close 的总等待时间 **≤ 36h**（硬上限）。  

### 0.2 约束（强）
- 不重造完整标签管理 UI：只做必要配置 + RunLog 历史侧边栏。  
- 默认不打扰：S4 Close 永远是最后一步；大量场景先 Discard 缓冲。  
- 安全第一：音频/AI 活跃/敏感/编辑态/输入焦点/表单脏数据 一票否决。  
- 多窗口正确性：所有策略按 `windowId` 隔离；音频豁免要跨窗口生效。  

---

## 1. 核心概念与术语

### 1.1 动作分级（Severity）
| 级别 | 名称 | 示例 API | 破坏性 | 频率策略 |
|---|---|---|---|---|
| S0 | 排序 | `tabGroups.move`, `tabs.move` | 低 | **高频**，0.8–1.8s 节流 |
| S1 | 折叠/展开 | `tabGroups.update({collapsed})` | 低 | 30s–2min |
| S2 | 重分组/剔离 | `tabs.group`, `tabs.move` | 中 | 2–10min |
| S3 | 归档/冻结 | 归档到 Archived 组；`tabs.discard` | 中高 | 10–30min |
| S4 | 关闭 | `tabs.remove` | 高 | **最慢**，阈值 + 闸门 + 预算 |

> 核心原则：**越破坏越慢**；S0 越频繁越能“丝滑”。

### 1.2 Ghost Tab
- Discarded 的 Tab：释放内存但保留标签。  
- 本方案把 Discard 作为 Close 的缓冲层，并加入“僵尸唤醒保护”。

### 1.3 锚点组（Anchor Group）
用户可把某个组固定在第 1 位（如音乐/主任务组），该组豁免组间排序。

---

## 2. 整体架构

### 2.1 组件划分
- **Service Worker（核心大脑）**
  - Fast-Track：评分、排序、折叠、归档、Discard
  - Slow-Track：DeepSeek 内容理解与回填
  - PolicyEngine：根据 tags+模式输出动作计划
  - Executor：执行动作（带预算、挂起监听、防抖）
  - GlobalState：跨窗口音频集合等全局状态
- **Content Script（感知器）**
  - DOM 轻量特征：标题、meta、H1、作者/频道、视频时长等
  - 输入焦点（Input Focusing）、表单脏数据（Form Dirty）、AI 活跃、播放状态
  - 内容 hash（contentHash），摘要 L1/L2（可配置）
- **Options/Popup（必要配置）**
  - 模式、阈值 override、DeepSeek key、白名单/保护站点、开关
- **RunLog Side Panel（历史）**
  - 批次展示、Impact 高亮、Undo/Restore

### 2.2 事件流（典型）
1. `tabs.onActivated` → 更新 TabState → 触发 FastTick（S0）  
2. `contentScript` 周期/事件发送 `SIGNAL`（input、dirty、ai、snippet）  
3. FastTick：计算分数、更新 tagsFast、执行排序（原子 move）  
4. SlowTick：选取候选 tab 批处理 DeepSeek，回填 tagsSlow  
5. PolicyEngine：根据 tags+阈值+闸门 决定 S1/S3/S4  
6. Executor：执行动作并写 RunLog（可撤销/恢复）

---

## 3. 数据模型（IndexedDB Schema）

> 所有表都应做版本化 migration；关键字段必须包含 `windowId`，避免跨窗口误伤。

### 3.1 TabStates
| 字段 | 类型 | 说明 |
|---|---|---|
| tabId | number | 标签 id |
| windowId | number | 多窗口隔离 |
| groupId | number\|null | 所属 tab group |
| url/title/domain | string | 基础信息 |
| contentHash | string | 内容 hash（增量 LLM） |
| tagsFast / tagsSlow | Tag[] | tags（fast/slow/user/system） |
| lastActivatedAt | number | 最近激活时间 |
| lastInteractionAt | number | 最近交互时间 |
| activeDwellMs | number | 前台停留累积 |
| activateEMA / interactEMA | number | 指数滑动均值 |
| returnCount | number | 回访次数 |
| pinned / audible | boolean | tabs API 状态 |
| isDiscarded | boolean | 是否被 discard |
| lastDiscardAt | number | 最近 discard |
| discardCount | number | discard 次数 |
| reactivatedAt | number | discard 后被激活 |
| shieldUntil | number | 僵尸唤醒盾牌结束 |
| hasUnsavedChanges | boolean | 表单脏数据（短 TTL） |
| lastDirtyAt | number | 脏数据时间戳 |

### 3.2 GroupMeta
| 字段 | 类型 | 说明 |
|---|---|---|
| groupId | number | 组 id |
| windowId | number | 多窗口隔离 |
| title/color | string | 原生组属性 |
| owner | enum | user/auto/mixed |
| isAnchor | boolean | 锚点保护（固定第一） |
| frozenUntil | number | 冻结窗口（防刚操作被改） |
| cohesion | number | 组内聚力 |
| noiseRatio | number | 噪声比例 |
| createdBy | string | eviction/manual/auto |
| lastMemberAddedAt | number | 临时组衰减用 |
| globalProtected | boolean | 全局音频豁免保护 |

### 3.3 RunLog
| 字段 | 类型 | 说明 |
|---|---|---|
| runId / batchId | string | 原子/批次 |
| timestamp | number | 时间 |
| windowId | number | 所属窗口 |
| severity | S0..S4 | 动作级别 |
| impact | Low/Medium/High | 侧边栏高亮（High 红） |
| actionType | string | move/collapse/archive/discard/close/evict/split/merge |
| affected | object | 影响对象（tabIds/groupId） |
| why | object | tags/特征贡献/LLM reason |
| undoData | object | 恢复快照（必须） |

### 3.4 UserPref
- `mode`：四档模式  
- `overrides`：按 tag 组合覆盖阈值  
- `tagWeights`：学习权重  
- `allowlist/blocklist`：站点策略  
- `llmSettings`：DeepSeek key、频率、批量、缓存 TTL  
- `modelVersion`：权重版本

---

## 4. Tag 体系（多标签、多来源）

### 4.1 Tag 定义
```ts
type Tag = { name: string; conf: number; source: "fast"|"slow"|"user"|"system" };
```

### 4.2 Tag 分类（建议全集）

#### Content（页面类型）
- `content.search_blank`
- `content.search_results`
- `content.landing`
- `content.video`
- `content.social`
- `content.news`
- `content.forum`
- `content.doc`
- `content.code`
- `content.mail`
- `content.ai_chat`
- `content.admin`
- `content.finance`
- `content.shop`
- `content.other`

#### Intent（任务意图）
- `intent.work` / `intent.research` / `intent.learn` / `intent.entertain`
- `intent.communicate` / `intent.manage` / `intent.purchase`
- `intent.debug` / `intent.plan`

#### Value（价值层级）
- `value.high` / `value.mid` / `value.low`
- `value.longform`（教程/长视频/纪录片）
- `value.reference`（规范/文档/issue/wiki）

#### State（强状态）
- `state.audible`（全局豁免）
- `state.playing_video`
- `state.ai_active`
- `state.editing`
- `state.input_focus`
- `state.form_dirty`
- `state.pinned`
- `state.discarded`
- `state.reactivation_shield`

#### Risk（风险/隐私）
- `risk.sensitive`
- `risk.auth`
- `risk.no_content_capture`

#### Noise（噪声/可清理）
- `noise.duplicate_url`
- `noise.near_duplicate`
- `noise.temp`
- `noise.short_dwell`
- `noise.low_interaction`
- `noise.scroll_hopping`
- `noise.clickbait`

> 核心：**策略基于 tags 组合**，不是单一类型。

---

## 5. 特征采集（Content Script）

> 目标：采集“足够决策”的信号，同时可控隐私与 token。

### 5.1 事件与信号
- **交互**：keydown/click/scroll 计数（粗粒度）
- **输入焦点**：`document.activeElement` 是否在 input/textarea/contenteditable（TTL 90s）
- **表单脏数据**：input/change 触发 `hasUnsavedChanges=true`（短 TTL）
- **AI 活跃**：textarea 输入 + role=log/aria-live DOM 更新（10min 窗口）
- **视频状态**：video 元素、播放状态、时长、频道/作者等
- **内容摘要**：
  - L0：title/url/domain/meta
  - L1：标题+H1/H2+meta+首屏文本片段（截断）
  - L2（白名单）：更长片段（<=4000 chars）

### 5.2 contentHash
- 由（title + H1 + meta desc + 关键片段）计算 hash
- 用于 Slow-Track **增量输入**：hash 不变只发行为数据

---

## 6. 评分公式（TabScore / GroupScore）

### 6.1 时间与 EMA
- `IdleAt = max(lastActivatedAt, lastInteractionAt)`
- `IdleTime = now - IdleAt`

EMA 更新：
\[
EMA \leftarrow \alpha x + (1-\alpha)EMA,\quad \alpha=0.15
\]

### 6.2 Recency（半衰期 45min）
\[
R = \exp\left(-\frac{t-lastActivatedAt}{\tau_r}\right),\ \tau_r=45\text{min}
\]

### 6.3 Heat / Dwell / Return
\[
H = clamp(0.6\cdot activateEMA + 0.4\cdot interactEMA, 0,1)
\]
\[
D = clamp\left(\frac{activeDwellMs}{10\text{min}}, 0,1\right)
\]
\[
B_{ret}=0.10\cdot clamp(\frac{returnCount}{3},0,1)
\]

### 6.4 Tag 加权（可学习）
\[
B_{tag}=\sum_{tag} w_{tag}\cdot conf(tag)
\]

### 6.5 TabScore（快路径主导）
\[
TabScore = 0.28H + 0.22R + 0.20D + B_{ret} + B_{tag} - P_{noise}
\]

#### 组内置顶（强规则）
1. `state.audible` 置顶  
2. `state.input_focus` / `state.form_dirty` / `state.editing` 前置  
3. `state.ai_active` 前置  
4. 其余按 TabScore 降序

### 6.6 GroupScore（TopK 防止“大组偏置”）
\[
TopK = mean(\text{top K TabScore}),\ K=3\text{或}5
\]
\[
GroupScore = 0.35TopK + 0.20GroupHeat + 0.15GroupRecency + 0.12Cohesion - 0.20NoiseRatio + 0.15FocusBoost
\]

---

## 7. S0 排序：滞回 + 锚点保护 + 原子 Move（性能/防抖）

### 7.1 滞回（Hysteresis）
- `StabilityThreshold = 0.05`
- 仅当：
\[
Score_{new} > Score_{current} + 0.05
\]
才触发组间移动（防止 0.85 vs 0.84 频繁交换）。

### 7.2 锚点保护（Anchor Protection）
- 用户通过组标题标记 `^` 或 `[PIN]`，或指定颜色（可配置）
- `isAnchor=true` 的组固定在 index=0，豁免组间排序

### 7.3 原子 Move（避免“标签跳舞”）
- 不逐个 move 造成中间态闪烁
- 先计算目标序列，再比较距离，只有足够“值得”才 move
- move 执行期间挂起监听（防自触发循环）

详见：[附录 B](#附录-b-原子-move-算法细节)

---

## 8. 语义分组：引力机制（Outlier Eviction）+ 兜底衰减

### 8.1 Outlier Eviction（优先剔离离群）
- 计算中心 `c=mean(v)`
- 距离：`d_i = 1 - cos(v_i, c)`
- 选 `d_i` 最大的 1–2 个 outlier：
  - 优先移入最相似的现有组（tag/向量相似度最高且>阈值）
  - 否则进入 `Temp · Misc`（createdBy=eviction）

> 直觉：工作组里顺手开查天气 → “剔除”比“对半拆分”更合理。

### 8.2 Temp-Group-Decay（临时组衰减）
- eviction 产生的临时组强制 `isAnchor=false`
- 若 30min 内没有新成员加入，且成员 <2：
  1) 合并回最相似大组
  2) 或归档到 Archived（Conservative 更偏向）
  3) Normal/Aggressive 可进入 Discard 队列（仍受闸门）

---

## 9. 生命周期治理（Fold/Archive/Discard/Close）与 ≤36h 上限

### 9.1 总原则
- Peace：不自动 Close
- Close 上限：任何自动 Close 的总时间 **≤36h**
- 对噪声：优先 Discard 缓冲，再 Close

### 9.2 基础阈值（默认，可 override）
| 动作 | Peace | Conservative | Normal | Aggressive |
|---|---:|---:|---:|---:|
| S0 排序节流 | 1.8s | 1.5s | 1.2s | 0.8s |
| S1 折叠 | 60m | 45m | 30m | 15m |
| S3 归档 | 12h | 8h | 6h | 2h |
| S2 Eviction 周期 | 10m | 8m | 5m | 3m |

### 9.3 娱乐/社交（低价值噪声）两段式
适用：`(intent.entertain OR content.social) AND value.low AND noise.*>=1` 且不命中保护
| 模式 | Discard Idle ≥ | Close 条件 |
|---|---:|---|
| Peace | 不做/可选 | 不关闭 |
| Conservative | 60m | Discard 后 60m 未回访→Close |
| Normal | 30m | Discard 后 60m 未回访→Close |
| Aggressive | 10m | Discard 后 60m 未回访→Close |

### 9.4 搜索两段式
| 类型 | Conservative | Normal | Aggressive |
|---|---|---|---|
| search_blank | Discard 60m → Close+60m | Discard 30m → Close+60m | Discard 10m → Close+60m |
| search_results | Discard 2h → Close+2h | Discard 1h → Close+2h | Discard 30m → Close+1h |
| landing+noise | Discard 6h → Close+6h | Discard 2h → Close+4h | Discard 1h → Close+2h |

---

## 10. Ghost Tab：Discard→Close 缓冲 + 僵尸唤醒保护

### 10.1 背景
Discard 后 tab 激活会 reload；在 Aggressive 下可能迅速再次 Discard，造成“死循环”。

### 10.2 ReactivationGracePeriod（复活宽限期）
- `ReactivationGracePeriod = 5min`
- `ShieldNoDiscardWindow = 60s`

当 `state.discarded` 的 tab 被激活：
1) `lastDiscardAt = now`（重置）
2) `reactivatedAt = now`
3) `shieldUntil = now + 5min`，标记 `state.reactivation_shield`
4) 盾牌期：至少前 60s 禁止 Discard；建议 5min 内更保守（提升 TabScore 下限）

---

## 11. Safe Gate（安全闸门）最终形态

### 11.1 硬保护（Close/Discard 一票否决）
- `state.audible`（全局）
- `state.ai_active`
- `risk.sensitive`
- `state.pinned`

### 11.2 软保护（禁止 Close，通常也避免 Discard）
- `state.input_focus`
- `state.form_dirty`
- `state.editing`
- `state.reactivation_shield`

### 11.3 Busy Gate（用户忙）
- 2s 内 ≥3 次 tab 激活 or 连续键入 → busy
- busy 时：仅执行 S0 的“最小排序”，禁 S2/S4，S3 仅限必要

---

## 12. 多窗口隔离 + 跨窗口联动：GlobalAudiblePriority

### 12.1 windowId 隔离
- 评分、阈值、动作计划：按 windowId 计算和执行

### 12.2 GlobalAudiblePriority（全局音频豁免）
- 维护 `globalAudibleTabIds`
- 任一窗口出声 tab：全局 `state.audible` 生效
- 对所有窗口治理：禁止 Discard/Close；并将其组标记 `globalProtected=true`（减少折叠/归档）

---

## 13. DeepSeek Slow-Track：输入/输出规范、增量摘要、省 token

### 13.1 调用触发（建议）
优先处理：
- 新建 tab
- Top 组内 tabs（影响排序大）
- 疑似 outlier、near-dup
- 视频/社交价值分层

### 13.2 增量摘要策略
- contentHash 变：发全量 L1/L2
- contentHash 不变：只发 Behavior + State + 当前 tags（重新评估 intent/value）

### 13.3 输出格式（必须 JSON + confidence）
- tags_add/remove（含 conf）
- intent/value_tier/importance
- outlier_in_group/dup_hint
- suggest_action（keep/archive/discard/close/evict/split/merge）
- confidence + reason_brief

执行规则：`conf < 0.7` 不执行 S2/S4。

详见：[附录 C](#附录-c-llm-prompt-模板结构化-json)

---

## 14. RunLog 侧边栏：Impact 高亮 + Undo/Restore 恢复序列

### 14.1 Impact
- Low：move/collapse/archive（灰/蓝）
- Medium：discard/evict（橙）
- High：close/split（红）

### 14.2 Close 的恢复序列（必须）
1) `tabs.create(url, active:false)`
2) `tabs.move(tabId, {index: originalIndex})`
3) 若原组存在：`tabs.group({tabIds:[tabId], groupId})`
4) 否则按组指纹重建组并 group
5) 恢复组 title/color/collapsed
6) 设置 `frozenUntil=now+10min` 防止刚恢复又被动

---

## 15. 自学习与持久化（Tag 权重学习 + 回滚）

### 15.1 学习目标
- 学习 `w_tag`、domain/channel 权重，使排序/清理更贴合用户

### 15.2 强信号
- Undo（尤其 close/split）→ 强负
- Close 后立刻 Restore → 强负
- 手动 pin/移到前/频繁回访 → 强正

### 15.3 回滚
- 权重版本化 `modelVersion`
- 7 天撤销率上涨 > 20% → 自动回滚

---

## 16. 模式与配置（Peace/Conservative/Normal/Aggressive + Override）

### 16.1 四档模式
- Peace：不自动 Close；折叠/归档为主
- Conservative：Discard 慢（娱乐 60m），Close 仍需观察
- Normal：Discard 中等（娱乐 30m）
- Aggressive：Discard 快（娱乐 10m）但 Close 仍需观察，防挫败

### 16.2 Override（用户自定义）
- 按 tag 组合覆盖阈值（例如 `content.forum+value.low`）
- 白名单：永不清理（支付/企业后台等）
- anchor 标记规则（标题/颜色）

---

## 17. 调度与预算（破坏性越大越慢）

### 17.1 预算（每轮最大动作数）
| 模式 | move组 | eviction | discard | close |
|---|---:|---:|---:|---:|
| Peace | 1 | 0 | 0/1（可选） | 0 |
| Conservative | 1 | 1 | 2 | 2 |
| Normal | 1 | 2 | 5 | 5 |
| Aggressive | 1 | 3 | 8 | 8 |

### 17.2 冻结窗口（FrozenUntil）
- 用户手动拖拽/改名/恢复 → 冻结该组 10min
- 避免“刚操作完就被插件重排”

---

## 18. 失败降级与异常处理清单
- DeepSeek 超时/额度：Slow-Track 降级，本地 TF-IDF/SimHash 继续运行
- content script 不可用：禁用 FormDirty/InputFocus 闸门的“询问”，但保留 audible/pinned 等硬保护；并自动提高 S4 的阈值（更保守）
- tabs API move/discard 失败：写 RunLog（impact=Medium），下轮重试但指数退避
- 组不存在/被用户删除：按组指纹重建（仅 auto/mixed），user 组不自动重建

---

## 19. 实施路线图（按风险递增）
1) S0：组间/组内排序 + 滞回 + anchor + 原子 move + 监听挂起
2) Safe Gate：audible/AI/inputFocus/formDirty/sensitive
3) Ghost Tab：Discard→Close + reactivation shield
4) Outlier Eviction + Temp-Group-Decay
5) DeepSeek：增量输入 + tags 回填 + 缓存
6) 自学习：tagWeights + 回滚

---

# 附录 A：PolicyEngine 伪代码（可直接开工）
```ts
type Mode = "peace"|"conservative"|"normal"|"aggressive";
type Severity = "S0"|"S1"|"S2"|"S3"|"S4";

type PlanAction = {
  severity: Severity;
  type: "MOVE_GROUP"|"MOVE_TAB"|"COLLAPSE_GROUP"|"ARCHIVE_GROUP"|"DISCARD_TAB"|"CLOSE_TAB"|"EVICT_OUTLIER"|"SPLIT_GROUP";
  windowId: number;
  groupId?: number;
  tabId?: number;
  targetIndex?: number;
  reason: { tags: string[]; brief: string; confidence?: number };
  impact: "Low"|"Medium"|"High";
};

function hasHardProtect(tags: Set<string>) {
  return tags.has("state.audible") || tags.has("state.ai_active") || tags.has("risk.sensitive") || tags.has("state.pinned");
}

function hasSoftProtect(tags: Set<string>, now: number, shieldUntil?: number) {
  const shield = shieldUntil && now < shieldUntil;
  return tags.has("state.input_focus") || tags.has("state.form_dirty") || tags.has("state.editing") || shield;
}

function isKillCandidate(tags: Set<string>) {
  // 低价值噪声候选（必须包含 noise + low value）
  const hasNoise = [...tags].some(t => t.startsWith("noise."));
  const low = tags.has("value.low");
  return hasNoise && low;
}

function policyEngine(ctx): PlanAction[] {
  const { mode, now, busy, budget, windowId, groups, tabs, overrides } = ctx;
  const plan: PlanAction[] = [];

  // 1) S0 排序（组间/组内）交给 scorer + atomicMoveBuilder 生成 MOVE actions（此处略）

  if (busy) return plan; // busy 只做最小 S0

  // 2) S2 Outlier Eviction（周期性）
  // 如果 cohesion 低，先 eviction 1-2 个 outlier（不直接 split）

  // 3) S3 Discard 队列（Ghost Tab 第一段）
  for (const tab of tabs) {
    const tags = tab.tagsSet;
    if (hasHardProtect(tags) || hasSoftProtect(tags, now, tab.shieldUntil)) continue;
    if (!isKillCandidate(tags)) continue;

    const discardThreshold = getDiscardThreshold(mode, tags, overrides);
    if (tab.idleTime >= discardThreshold && !tab.isDiscarded) {
      if (budget.discard <= 0) continue;
      plan.push({
        severity:"S3", type:"DISCARD_TAB", windowId, tabId:tab.tabId,
        reason:{tags:[...tags], brief:"low-value noise -> discard buffer"}, impact:"Medium"
      });
      budget.discard--;
    }
  }

  // 4) S4 Close（Ghost Tab 第二段：已 Discard + 观察期）
  if (mode === "peace") return plan;
  for (const tab of tabs) {
    const tags = tab.tagsSet;
    if (hasHardProtect(tags) || hasSoftProtect(tags, now, tab.shieldUntil)) continue;
    if (!tab.isDiscarded) continue;

    const closeAfter = getCloseAfterDiscard(mode, tags, overrides); // e.g. 60m/2h etc
    const notRevisited = (now - tab.lastActivatedAt) >= closeAfter;
    if (notRevisited) {
      if (budget.close <= 0) continue;
      plan.push({
        severity:"S4", type:"CLOSE_TAB", windowId, tabId:tab.tabId,
        reason:{tags:[...tags], brief:"discarded + not revisited -> close"}, impact:"High"
      });
      budget.close--;
    }
  }

  return plan;
}
```

---

# 附录 B：原子 Move 算法细节
```ts
/**
 * 原子 Move（组内/组间通用）
 * 输入：currentOrder(tabIds), targetOrder(tabIds)
 * 输出：一组从左到右的 move 操作（或空）
 */
function buildAtomicMoves(currentOrder: number[], targetOrder: number[]) {
  const pos = new Map<number, number>();
  currentOrder.forEach((id, idx) => pos.set(id, idx));

  // displacement 计算（工程优先，比 Levenshtein 更快）
  let maxDisp = 0, totalDisp = 0;
  targetOrder.forEach((id, targetIdx) => {
    const cur = pos.get(id) ?? -1;
    if (cur >= 0) {
      const d = Math.abs(cur - targetIdx);
      maxDisp = Math.max(maxDisp, d);
      totalDisp += d;
    }
  });

  // 阈值：太小不做，避免抖动
  if (maxDisp < 3 || totalDisp < 8) return [];

  // 构造从左到右的 move 序列
  const ops: {id:number; index:number}[] = [];
  let working = currentOrder.slice();
  for (let i=0;i<targetOrder.length;i++) {
    const id = targetOrder[i];
    if (working[i] === id) continue;
    const j = working.indexOf(id);
    if (j < 0) continue;
    // 记录 move
    ops.push({id, index:i});
    // 在内存里同步执行（模拟）
    working.splice(j,1);
    working.splice(i,0,id);
  }
  return ops;
}

/**
 * 执行时：isApplyingMoves=true，挂起监听；
 * 依次 await tabs.move(op.id,{index:op.index});
 * 完成后 isApplyingMoves=false，再触发一次轻 refresh。
 */
```

---

# 附录 C：LLM Prompt 模板（结构化 JSON）

## C1. 系统消息（建议）
```json
{
  "role": "system",
  "content": "You are a browser tab governance classifier. Output STRICT JSON only. No extra text. Use provided schema."
}
```

## C2. 用户消息（全量）
```json
{
  "role": "user",
  "content": {
    "task": "tab_tagging",
    "schema": {
      "tags_add": [{"name":"string","conf":"0..1"}],
      "tags_remove": [{"name":"string","conf":"0..1"}],
      "intent": "work|research|learn|entertain|communicate|manage|purchase|debug|plan|other",
      "value_tier": "high|mid|low",
      "importance": "0..1",
      "outlier_in_group": "0..1",
      "dup_hint": "none|duplicate_url|near_duplicate",
      "suggest_action": "keep|archive|discard|close|evict|split|merge",
      "confidence": "0..1",
      "reason_brief": "string<=160"
    },
    "input": {
      "meta": {"url":"...", "domain":"...", "title":"...", "h1":"...", "desc":"...", "author_or_channel":"..."},
      "content_l1": "....(truncate to 1200-1800 chars)",
      "behavior": {"idle_minutes": 42, "dwell_minutes": 8, "activate_ema": 0.6, "interact_ema": 0.3, "return_count": 1},
      "state": {"audible": false, "editing": false, "input_focus": false, "ai_active": false, "sensitive": false},
      "context": {"mode":"normal", "window_id": 12, "group_title":"Work", "group_tags_overview":["content.doc","intent.work"]}
    }
  }
}
```

## C3. 用户消息（增量：contentHash 不变）
```json
{
  "role": "user",
  "content": {
    "task": "tab_reassessment_incremental",
    "note": "contentHash unchanged; only behavior/state changed. Re-evaluate intent/value.",
    "input": {
      "meta": {"url":"...", "domain":"...", "title":"..."},
      "behavior": {"idle_minutes": 55, "dwell_minutes": 9, "activate_ema": 0.52, "interact_ema": 0.21, "return_count": 2},
      "state": {"audible": false, "editing": false, "input_focus": false, "ai_active": false, "sensitive": false},
      "existing_tags": ["content.video","intent.entertain","value.mid"]
    }
  }
}
```

---

# 附录 D：默认常量与推荐参数

| 常量 | 默认值 | 说明 |
|---|---:|---|
| StabilityThreshold | 0.05 | 组间滞回阈值 |
| ReactivationGracePeriod | 5min | Ghost Tab 复活宽限 |
| ShieldNoDiscardWindow | 60s | 前 60s 禁止再次 Discard |
| InputFocusTTL | 90s | 输入焦点保护窗口 |
| TempGroupDecayWindow | 30min | 临时组衰减窗口 |
| ScoreRecencyHalfLife | 45min | Recency 半衰期 |
| CloseUpperBound | 36h | 自动关闭硬上限 |
| EMA alpha | 0.15 | EMA 更新参数 |
| AtomicMove maxDisp gate | 3 | maxDisplacement 小于则不动 |
| AtomicMove totalDisp gate | 8 | totalDisplacement 小于则不动 |
| FreezeAfterUserAction | 10min | 用户操作后冻结组防干预 |

---

> 完整方案到此结束。你可以直接把本文件拆成：需求（功能/模式/阈值）→ 设计（Tag/公式/闸门）→ 实现（PolicyEngine/Executor/DB）。

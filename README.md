# auratab（中文说明 · 详细版）

auratab 是面向 Edge/Chromium 的工业级标签页治理扩展，提供“排序 + 折叠 + 归档 + 冻结 + 关闭”的全链路自动化治理，并保留可撤销/可恢复能力。核心策略以 Tag 驱动，支持快慢双轨（Fast/Slow）与多窗口隔离。

---

## 功能一览
- 原生 Tab Groups 治理（不重造完整侧边栏）
- S0–S4 分级动作：排序、折叠、剔离/分组、归档/冻结、关闭
- 安全闸门：音频/输入/编辑/AI 活跃一票否决
- Ghost Tab：Discard → Close 缓冲 + 复活护盾
- 多窗口隔离 + 全局音频豁免
- RunLog 侧边栏：运行批次/变化/Undo
- LLM 慢速轨道：语义标签、组名建议、合并建议
- 自动/手动执行：可切“仅手动执行”并一键触发

---

## 快速上手
1) 打开 Edge/Chromium → 扩展 → 开发者模式  
2) “加载已解压的扩展”，选择本目录  
3) 打开 Popup → 选择模式、启用/仅手动执行  
4) 打开 Options → 配置白名单/黑名单/LLM  
5) 侧边栏 RunLog 查看详细运行记录与 Undo  

---

## 核心机制

### 1) 快慢双轨
- **Fast‑Track**：高频评分与排序（S0）、折叠（S1）  
- **Slow‑Track**：低频 LLM 理解，输出标签、组名建议、合并建议  

### 2) Tag 体系（简要）
Content / Intent / Value / State / Noise  
示例：`content.doc` `intent.work` `value.high` `state.audible` `noise.near_duplicate`

### 3) 安全闸门
- 硬保护：音频、AI 活跃、敏感、Pinned  
- 软保护：输入中、表单脏数据、编辑中  
- Busy Gate：频繁切换仅做最小排序  

### 4) Ghost Tab
Discard 作为 Close 缓冲，激活后 5 分钟护盾，避免死循环。

---

## 模式说明
- **安静（Peace）**：不自动关闭  
- **保守（Conservative）**：慢速清理，安全优先  
- **正常（Normal）**：平衡模式  
- **激进（Aggressive）**：更积极清理，高危动作自动执行  

---

## 配置说明（Options）
### 1) 白名单 / 黑名单
输入域名（逗号分隔），支持子域匹配。

### 2) 覆盖规则（Overrides）
可视化配置 Tag 组合阈值，也支持 Advanced JSON。  
示例：`content.social+value.low`

### 3) LLM 参与度
低 / 中 / 高  
高：更频繁的组级总结与漂移复查  

### 4) LLM 预算
设置每小时/每日预算，超预算自动跳过 LLM 并记录日志。

---

## LLM 作用（深入）
LLM 不直接替代规则引擎，主要“增强理解”：
- 输出语义标签（tags）  
- 生成组名建议  
- 给出合并/剔离建议  
在高置信度下自动执行低风险动作，高危动作需确认。

---

## 高危动作确认（气泡）
高危动作：Close  
策略：
- **激进**：自动执行  
- **正常**：气泡 + 60 秒内活跃自动确认  
- **保守**：气泡 + 60 秒内活跃自动取消  
人不在电脑前时不计时。

---

## RunLog（运行记录）
显示：
- BATCH / BATCH_DIFF  
- 用户操作（移动/激活）  
- LLM 更新（含请求/响应详情）  
可展开查看详细 JSON。

---

## 目录结构
- `manifest.json`
- `src/background/` 服务工作线程
- `src/content/` 内容脚本
- `src/policy/` 策略/评分/治理逻辑
- `src/executor/` 执行动作与撤销
- `src/ui/` Options/Popup/SidePanel

---

## 隐私说明
内容采集：标题、H1、短文本片段、交互信号。  
未配置 LLM 时不发送网络请求。  
更多见 `docs/privacy.md`。

---

## 常见问题
- 看不到配置？请点 Popup 的“打开设置”。  
- 日志太多？可在侧边栏只看 BATCH/BATCH_DIFF。  
- LLM 测试失败？确认 endpoint 是否正确（base_url 会自动补全）。  

---

需要更深度的技术细节，请参考 `AuraTab_Pro_vNextPlus_Spec.md`。

# auratab（中文说明 · 详细版）

auratab 是一个面向 Edge/Chromium 的工业级标签页治理扩展，提供“排序 + 折叠 + 归档 + 冻结 + 关闭”的全链路自动化治理，同时保留可撤销与可恢复能力。核心策略以 Tag 驱动，并支持快慢双轨（Fast/Slow）与多窗口隔离。

## 主要特性
- 原生 Tab Group 治理（不重造完整侧边栏）
- S0-S4 分级动作：排序、折叠、分组/剔离、归档/冻结、关闭
- Safety Gate：音频/输入/编辑/AI 活跃等一票否决
- Ghost Tab：Discard → Close 缓冲 + 复活护盾
- 多窗口隔离 + 全局音频豁免
- RunLog 侧边栏：动作可视 + Undo 恢复
- 可选 Slow-Track（LLM）语义标注

## 运行环境
- Edge/Chromium（Manifest V3）
- 需要启用开发者模式以加载“已解压扩展”

## 安装与使用
1) 打开 Edge/Chromium → 扩展 → 开发者模式  
2) 选择“加载已解压的扩展”，指向此目录（`E:\Projects\helper`）  
3) 点击扩展图标打开 Popup，设置模式/启停  
4) 打开 Options 页面配置白名单、黑名单、LLM 设置  
5) 打开侧边栏（Side Panel）查看 RunLog 并支持 Undo  

## 操作说明
- 模式切换：Peace/Conservative/Normal/Aggressive  
  - Peace：不自动关闭，仅最保守治理  
  - Conservative：缓慢丢弃/关闭  
  - Normal：平衡模式  
  - Aggressive：更快丢弃，关闭仍有保护  
- 启用/停用：Popup 或 Options 中可切换  
- 白名单/黑名单：Options 中填写域名（逗号分隔），支持子域匹配  
- Overrides：Options 中填写 JSON 覆盖阈值（支持 tag1+tag2 组合）  
- RunLog：查看执行动作；关闭动作可 Undo 恢复  

## LLM（可选）
若需要 Slow-Track 语义标注：
- Options 中填写 `LLM Endpoint` 与 `API Key`
- 可配置调用频率、批次与超时
- 未配置时不会发送任何网络请求

## 核心机制概览
### 1) 快慢双轨
- Fast-Track：高频评分与排序（S0）、折叠（S1）  
- Slow-Track：低频语义理解，输出标签和建议动作（不阻塞 UI）  

### 2) Tag 体系（简要）
- Content：search/video/social/doc/ai_chat 等  
- Intent：work/research/learn/entertain 等  
- Value：high/mid/low  
- State：audible/input_focus/form_dirty/ai_active 等  
- Noise：duplicate_url/near_duplicate/short_dwell 等  

### 3) 安全闸门（Safe Gate）
- 硬保护（禁止 Discard/Close）：音频、AI 活跃、敏感、Pinned  
- 软保护（尽量避免 Discard/Close）：输入、表单脏数据、编辑中  
- Busy Gate：短时间频繁切换仅执行最小排序  

### 4) Ghost Tab
- Discard 作为 Close 的缓冲层  
- 复活后 5 分钟护盾，避免重复 Discard  

## 数据与隐私
- 本地存储：IndexedDB 与 chrome.storage
- 内容采集：标题、H1、短文本片段、交互信号
- 未配置 LLM 时，不会向外发送数据

## 目录结构
- `manifest.json`
- `src/background/` 服务工作线程
- `src/content/` 内容脚本
- `src/policy/` 策略/评分/治理逻辑
- `src/executor/` 执行动作与撤销
- `src/ui/` Options/Popup/SidePanel

## 常用场景示例
- 学习/工作窗口：加入白名单域名以防止误清理  
- 娱乐/社交：保持默认或 Aggressive 模式快速清理低价值标签  
- 大量搜索页：Discard 先行，Close 延后  

## 进阶配置建议
- 若误清理：调高模式（Normal → Conservative），或添加白名单  
- 若希望更激进：切换 Aggressive，并配置 LLM 以提升识别准确率  
- 若设备资源紧张：启用更强的 Discard 行为  

## 常见问题
- 不会自动关闭？请检查模式是否为 Peace，或是否命中保护闸门。
- RunLog 无记录？需要有治理动作触发才会记录。
- 音频播放导致不清理？全局音频豁免属于安全闸门设计。
- 侧边栏看不到？确认浏览器版本支持 Side Panel。

---
如需更深度的策略定制或扩展，请参考 `AuraTab_Pro_vNextPlus_Spec.md`。

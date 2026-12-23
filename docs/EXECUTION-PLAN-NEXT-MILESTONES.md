# MTB Suspension Lab — 下一阶段执行计划

**制定日期：** 2026-12-23  
**计划状态：** P2 本地 Bike Garage/AnalysisRun 已通过 CI；P3 单标签恢复、跨标签页同步互斥、跨标签账号切换/隔离、远端提交后响应丢失恢复、Chromium 完整 profile 正常关闭/重启、Linux 进程级 `SIGKILL` 后重新登录恢复账号 Bike Profile/outbox，以及 IndexedDB 版本升级通知均已通过 disposable local Supabase + Chromium CI；硬终止后 Auth session 自动恢复、OS 崩溃/断电、托管 Supabase、账号导出/删除/生产备份恢复和真实设备 QA 仍未完成  
**当前执行分支：** `p3-multitab-crash-recovery`（基于 `p3-browser-recovery-e2e`，再基于 `0.8.0-domain-foundation`，尚未合并）  
**上游稳定基线：** 0.7.0-engineering-foundation  
**产品方向与验收：** Elliot  
**技术研究、架构、实施、测试与文档：** Alex

## 0. 执行原则

1. **先定义数据，再开发依赖数据的功能。** Bike Garage、Kinematics、Demo 和未来 Community 必须共用一套可版本化的数据契约。
2. **先实现私有账号车库，再考虑社区。** 0.8.0 的目标是用户登录后拥有自己的私人自行车档案、跨设备访问与完整导出；论坛不进入当前主线。
3. **本地存储不等于账号存储。** IndexedDB 作为离线缓存/工作副本；账号云端保存必须由经过安全验证的服务端实现。
4. **运动学动画不冒充动力学。** Kinematic Playback 和 Dynamic Ride Simulation 必须是两个明确的模型层级。
5. **扩展数据表达，不虚报求解器支持。** 数据格式可以预留更复杂拓扑，但界面只允许计算已实现并独立验证的机构。
6. **每个真实车型记录来源与误差。** 没有公开的 pivot 坐标就明确标注未知，不从营销图片猜出坐标后称为 OEM。
7. **main 保持稳定。** 所有后续代码在独立功能/版本分支；不重建历史、不直接 force-push、不未经审查合并 main。
8. **先完成一个可验收切片，再扩展。** 每个阶段均以代码、测试、CI、文档和明确验收条件为完成依据。
9. **跨端、中文与专业 UI 是贯穿工作，不是最后补丁。** 每个新页面和交互必须从一开始考虑桌面、触屏和简体中文。

## 1. 当前基线

### 已实现并通过 CI

- React + TypeScript + Vite 工程；独立 Single Pivot 与 planar Four-bar coupler-axle 求解器。
- 后轴轨迹、避震器长度/压缩、垂直杠杆比、路径运动比、瞬时中心和结构化诊断。
- Bike Profile v1 领域模型、JSON Schema、运行时验证、导入/导出和迁移适配器。
- Bike Garage：多车档案、11 项车架几何尺寸的新增/编辑、每尺码独立数据、Unicode 文件名导出、删除二次确认。
- Suspension Setup：创建/原位编辑 Single Pivot 与当前 Four-bar coupler-axle 模型；拓扑切换会清理不再适用的点位来源。
- AnalysisRun v1 不可变快照、本机/账户分区历史、验证导入/导出；编辑源模型不会改变已存快照。
- Supabase Auth UI：在配置 Supabase URL + publishable key 的环境中支持邮箱注册、登录、会话恢复和本机登出。
- 账户分区 IndexedDB：Bike Profile 与 AnalysisRun 分区保存；本地记录、账户缓存互相隔离；登录不会自动认领设备本机数据。
- 持久 SyncMetadata / outbox：账户编辑与本地数据、同步状态和待发送 payload 在 IndexedDB 事务中原子写入。
- AccountSyncCoordinator：用户点击 Sync now 后先拉取/合并远端快照，再按依赖顺序推送可执行操作；包含 session/account guard、幂等恢复、有限重试和 durable conflict 记录。相同 revision 内容不一致、AnalysisRun 同 ID 内容不一致及分页拉取中的远端缺失，都会保留两份数据并进入 conflict，而非静默覆盖/删除。
- 冲突处理：Bike Profile 支持 Keep local / Keep remote，以及按差异字段逐项选择本地或远端值的合并；普通对象递归比较，数组作为整体字段选择，合并结果通过完整 Bike Profile domain validation 后，以观察到的远端 revision 作为 CAS 基准排队。AnalysisRun 保持不可变：Keep local 在保留远端原 ID 后另存新 ID；不允许字段合并。解决动作原子更新实体、metadata、outbox 和历史记录；账户面板可浏览最近的已解决记录并导出原始两份 JSON。
- 本地 Supabase CLI / PostgreSQL 17 migration、两份 pgTAP / 36 项断言，以及双 Auth 用户 + JWT 的 PostgREST HTTP 安全集成测试。

**最新实现验收 CI：** [Run #602](https://github.com/Ellijiang/mtb-suspension-lab/actions/runs/51333606305)，commit `7ce7240f43e0c1407691165eecad59b0ed5d9d29`：TypeScript、生产构建、**215 unit tests / 27 files**、17 standard Chromium E2E、2 pgTAP files / 36 assertions、1 local dual-account Auth/PostgREST HTTP integration 和 **8 authenticated browser-recovery E2E** 全部通过。新增第八条认证浏览器场景会对专属 Chromium profile 下的进程组执行 `SIGKILL`，以同一 profile 重启；因 Auth localStorage session 不存在而重新登录，随后确认原 Bike Profile 和 outbox 仍在、重试后远端仅一条记录且无冲突。自动登录恢复不属于该场景的通过标准。

### 当前边界与未完成项

- 公共 Pages 预览没有配置托管 Supabase URL / publishable key，因此公开站点目前仍为 device-only；当前代码中的登录与 Sync now 仅在配置项目的环境可用。
- 同步是用户主动点击，不是应用启动自动同步、后台任务或 realtime。
- 冲突快照保留与导出、Bike Profile Keep local / Keep remote / 字段级合并、AnalysisRun 不可变副本处理，以及可浏览的已解决冲突历史 UI 已实现并通过当前 CI。断网、刷新、重新登录后的端到端恢复验收仍需继续扩展。
- 没有托管 Supabase 双账号验收、生产备份/恢复、账号删除/导出闭环或杭州目标网络 DNS/TLS/p95 测量；Supabase 仍是候选，不把本地 POC 说成生产服务。Chromium 同源多标签、完整 profile 正常关闭/重新启动、Linux 进程级 `SIGKILL` 后重新登录恢复账号 Bike Profile/outbox，以及 IndexedDB versionchange UI 已通过本地 CI；硬终止后的 Auth 自动登录、OS 崩溃、断电与存储损坏仍未验证。
- 四连杆当前只支持 coupler-axle planar adapter；没有任意拓扑求解、完整前叉、整车 ground-frame、轮胎接触或时域动态骑行模拟。
- 没有已验证的 Commencal/OEM suspension pivot coordinate dataset；真实 iPhone/iPad Safari、触屏和完整桌面浏览器矩阵仍待验收。

### 0.8.0 domain foundation — implementation notes

- BikeProfileDocument v1 preserves frame sizes, coordinate systems, configuration state selections, components, suspension models and per-field geometry provenance.
- AnalysisRun snapshots record source profile revision, complete inputs, metric-definition version, exact Git SHA, result samples and diagnostics.
- Account data is namespaced by authenticated user ID. Local-only records are not silently assigned to the next logged-in account.
- The local sync outbox is dependency-aware: source profile upload precedes AnalysisRun creation; an AnalysisRun is uploaded before its source profile's pending remote delete.
- Public preview and development branch are separate artifacts. The active dev branch is not automatically deployed to Pages.
- Resolved conflict history remains stored locally and is browsable from the account panel; unresolved conflicts remain separately actionable.

## 2. 总体路线与阶段门槛

| 阶段 | 目标 | 主要交付 |
|---|---|---|
| P0 | 研究收敛与规格冻结 | 数据字典、JSON 契约、账号方案 POC 规格、模拟器模型规格 |
| P1 / 0.7.x | 可靠性收尾 | solver 分支/奇异性、拖动交互、错误反馈和测试加固 |
| P2 / 0.8.0-A | 自行车数据基础 | Bike Profile schema、尺码、配置、组件、来源与迁移 |
| P3 / 0.8.0-B | 私有账号车库 | 登录、个人数据隔离、云端保存、离线缓存、导入/导出 |
| P4 / 0.8.0-C | 真实车型数据 | 小规模高质量样本、照片标定流程、数据可信度 |
| P5 / 0.9.0-A | 二维运动学演示 | 整车侧视场景、前后轮/前后悬架运动学播放、时间轴和同步指标 |
| P6 / 0.9.0-B | 动态模型验证 | 前叉/轮胎子系统实验、参数识别、前后耦合模型可行性验证 |
| P7 / 1.0.0 | 稳定发布 | 双端 QA、中文完整本地化、数据迁移、性能与工程验收 |
| P8 / 1.1.0+ | 社区与更高级模型 | 公共车型分享、版本/权限/归属、更多拓扑与高级动力学 |

**顺序约束：** P2/P3 是 0.8.0 的核心；账号方案 POC 必须在正式接入云端数据前通过。P5 可复用 P2 的车型模型，但 Kinematic Playback 不需要等待完整 Dynamic Simulation。P6 独立研究，不阻塞先交付诚实、可验证的运动学演示。

## 3. P0 — 研究收敛与规格冻结（进行中）

**目标：** 将已有研究草案收敛为开发人员能直接实现、测试人员能明确验收的契约。首版 Bike Profile v1 和迁移适配器已经进入代码；下列尚未完成项仍是阶段门槛。

### P0.1 自行车数据契约

**已进入代码：** BikeProfileDocument、FrameSize、BikeConfiguration、ComponentInstance、SuspensionModel、GeometryObservation，以及单 Pivot / 当前四连杆 solver adapter。关系约束由运行时 validator 检查。

**已落入代码：** AnalysisRun v1 不可变契约及独立 JSON Schema；保存时要求精确 40 位 Git SHA。

**已通过 CI 的外部 JSON Schema 验证：** Ajv draft 2020-12 + formats 对完整 Single Pivot/Four-bar Bike Profile 和两种 AnalysisRun 结果分支执行校验，并测试无效载荷拒绝。

**仍需补强：** 完整字段数据字典审查、真实型号数据映射和长期 schema/runtime-validator 一致性回归。

必须持续遵守以下领域对象及关系：

- **BikeProfile**：用户拥有的自行车档案；身份字段可以为空，支持完全自定义车辆。
- **FrameSize**：尺码与车架几何；允许多尺码共用或覆盖悬架点位。
- **BikeConfiguration**：轮径、前叉长度/配置、几何 flip-chip、shock-anchor、轮胎尺寸等离散/连续配置。
- **ComponentInstance**：该车实际安装的 fork、shock、wheel/tyre 等实例。
- **SuspensionModel**：刚体、关节、命名附件、参考姿态、自由度、装配分支及求解器兼容状态。
- **GeometryObservation**：字段/点位的来源、测量方法、日期、误差、不确定度和验证状态。
- **AnalysisRun**：不可变计算输入快照、solver 版本、metric 定义版本、结果和诊断；允许脱离真实 BikeProfile 独立存在。

### P0.2 坐标与单位契约

**已落入代码：** frame-side-view、BB/custom 原点、custom origin offset、+X forward、+Y up、mm/rad，以及 SuspensionModel 和 FrameSize 坐标系一致性校验。

坐标与单位契约：
- 2D side-view 模型，长度 mm，角度内部 rad。
- 默认 BB 原点，+X 指向前轮，+Y 向上。
- 悬架参考姿态为 top-out（全伸展），除非模型显式声明其它姿态。
- frame-relative 后轮数据必须清楚标记；没有整车姿态解算时不得标成 ground/world trajectory。
- 所有坐标记录都必须绑定 coordinate-system ID；不得混合不同原点或轴向的数值。

### P0.3 JSON 文件契约

**已落入代码并通过 CI：** Bike Profile v1 JSON Schema、AnalysisRun v1 JSON Schema、运行时校验器、JSON import/export、旧 ProjectDocument v1 的独立 StandaloneStudy 迁移。Ajv draft 2020-12 + formats 校验完整 Single Pivot/Four-bar Bike Profile 与 AnalysisRun fixture，并拒绝错误的 SHA 和结果分支。

**仍需完成：** schema/runtime validator 的持续一致性回归、导入预览和用户界面字段级错误定位。

交付：
- 可读、带 document type 和 schema version 的 Bike Profile JSON。
- 单个 Analysis Run 的独立导出格式。
- 多配置/多尺码示例 fixture。
- JSON Schema 或等效运行时验证器。
- 导入前预览、字段级错误定位和安全拒绝策略。
- 往返 round-trip 测试；不得在未知字段/版本时静默丢弃数据。

旧 ProjectDocument v1 保留导入适配器，转成独立 StandaloneStudy 或兼容的 Analysis 工作区。不得直接将旧机构记录误当成完整 BikeProfile，也不得覆盖用户旧存档。

### P0.4 求解器映射

**已落入代码：** Bike Profile → Single Pivot / 当前 Four-bar 求解器的 adapter。它从选定 Configuration 的唯一 rear-shock component 读取 strokeMm，并拒绝未知行程、unsupported topology 与非 top-out 参考姿态。

用统一的 SuspensionModel 表达机构，但使用专用 solver adapter 处理已验证的拓扑：
- 当前 Single Pivot adapter。
- 当前初始 Four-bar adapter。
- 未支持的机构可以编辑/保存为研究数据，但必须显示“尚不能计算”。
- 研究并决定后轴 Attachment 应如何指定其所属刚体；当前四连杆模型把 axle 固定在 coupler，需要作为明确的兼容性限制。
- 六连杆、滑动副、3D 不纳入 0.8.0 的计算承诺。

### P0.5 完成标准

- 数据字典、关系图、JSON 示例和迁移策略通过内部一致性检查。
- 同一份示例 JSON 可校验、保存、读取、导出、再次导入，且数据不丢失。
- 尺码、配置、模型拓扑、组件与分析快照概念没有混用。
- 记录哪些字段必填、可选、未知和派生。
- 对未支持机构有明确的 UI 和计算状态。

---

## 4. P1 — 0.7.x 工程可靠性收尾

**目标：** 以有限改动稳住现有计算基础，不把 0.7.x 变成大型重写。

### 工作项

1. 检查 Four-bar 分支定义与扫掠连续性，建立高采样与低采样对照测试。
2. 对扫掠区间进行 Toggle / circle-tangency 检查，确保奇异边界不会因采样稀疏而被跳过。
3. 定义 near-toggle / near-singular 诊断尺度，避免仅依赖随意的固定阈值。
4. 明确有效行程区间、不可达区间和停止位置；不得在分支边界自动跳到另一装配分支。
5. 验证所有几何拖动点、数值输入和无效状态恢复；检查 pointer event、鼠标和触屏是否产生重复或丢失事件。
6. 为错误几何保留最后有效画面时，必须明确显示“当前编辑无效/画面为上一次有效结果”，不可静默让用户误以为结果代表新输入。
7. 补充高价值数学回归：杆长不变、闭环残差、附件刚体距离、分支不变、导数与独立有限差分一致。
8. 以真实设备测试至少完成一次 iPhone Safari 触控冒烟；自动化 viewport 仅作为补充。
9. 优先修复影响数据正确性和触屏编辑的缺陷；不在此阶段重做整个视觉系统。

### P1 完成标准

- 所有 sweep 样本具有明确的连续分支身份或可解释的无效边界。
- Toggle 边界在不同 sampleCount 下被稳定发现。
- 不可达/奇异/超行程状态不会产生看似有效的错误数值。
- 桌面鼠标和触屏交互均有测试记录。
- CI 全绿，实施状态文档同步。
- 0.7.x 仅在以上门槛达到后进入下一阶段。

---

## 5. P2 / 0.8.0-A — 自行车数据模型与本地个人车库（已实现首版）

**目标：** 用户可以创建、编辑、保存和重用自己的自行车档案。

目前已提交 Profile schema、validator、JSON 交换、solver adapter、revision-aware IndexedDB repository 和用户可见的 Bike Garage UI。Suspension Setup 与 AnalysisRun 本地历史/导出也已连通。首版是 local-only；账号云端层仍属于 P3，不会被标成已交付。

### P2.1 创建方式

先实现两条入口，底层共用相同 schema：

- **引导模板模式：** 身份信息 → 尺码 → 车架几何 → 悬架类型 → 来源方式 → 组件/配置 → 验证 → 保存。
- **高级自定义模式：** 数值坐标、刚体/关节、安装点、参考坐标、来源及误差直接编辑。

第一版模板只提供求解器已支持的 Single Pivot 和初始 Four-bar；不支持计算的拓扑只能保存为研究草稿，并显示限制。

### P2.2 个人车库功能

- 新建、命名、编辑、复制、归档、恢复、删除自行车。
- 多尺码、多配置及组件组合。
- 列表/搜索/筛选和最近修改记录。
- 从车库选择车型进入 Kinematics Lab。
- 用户可以在同一车型下创建多个独立 Analysis Run。
- 用户可以随时导出完整 Bike Profile 与分析快照。
- 对来源未知的字段保留“未知”，不自动填假值。
- 变更真实车型档案时保留历史分析所使用的输入快照。

### P2.3 Photo Trace（不作为车库首发阻塞项）

先实现照片底图与尺度/方向标定的研究原型，再决定是否纳入首个车库版本：
- 支持旋转、镜像和缩放。
- 使用已知尺寸做尺度标定，尽量用第二个独立尺寸检查。
- 允许标注 pivot/axle/shock eye。
- 保存原图引用、标定参数和点位来源。
- 将结果标为 Calibrated Photo / Estimated，并记录不确定度。
- 不允许单张斜拍照片被标为 OEM-verified。

### P2 完成标准

- 用户从空档案创建一辆车，保存后能重新打开和编辑。
- 能创建两个尺码和两个不同配置，并在它们之间切换。
- 能从车辆档案启动已有求解器支持的运动学分析。
- 不支持的结构会被明确阻止求解，但允许作为草稿保存。
- Bike JSON 导出/导入完整保留单位、坐标系、来源、不确定度、配置和版本。
- 旧 ProjectDocument 可导入，且其原始计算含义不被改变。

---

## 6. P3 / 0.8.0-B — 私有账号、云端保存与离线工作

**目标：** 自行车档案真正属于用户账号，而不是仅保存在当前浏览器。

### P3.1 后端验证顺序

**当前研究结论：** Supabase 是当前已完成本地 POC 并已接入客户端代码的首个候选；还没有完成托管服务/生产选型。Appwrite 与 Firebase 保留为对照。不能把本地 CLI 栈的绿灯直接等同于托管服务的可用性、地区网络表现或生产准备就绪。

**已完成的本地数据库/API POC：**

- Supabase CLI v3 + PostgreSQL 17 本地栈，迁移文件在 supabase/。
- Bike Profile 以版本化 JSONB 聚合保存，关系表记录 owner、revision 和查询字段。
- AnalysisRun 独立存储且为 create-only；不设置 source profile 外键，因此删除车辆不会级联删除历史快照。
- Bike Profile 更新使用数据库 revision trigger 和 compare-and-swap。
- RLS / grants 阻止匿名访问、跨用户访问、owner/source tampering 和 stale revision。
- 两个临时 Auth 用户通过独立 JWT 调用实际 PostgREST API；CI 覆盖 profile CRUD、CAS、匿名拒绝、跨账号 source profile 和 AnalysisRun 不可变性。

**已经接入 UI 的应用层：**

- SupabaseRestClient 只接受 publishable key + 当前用户 access token，不含 service-role/admin 能力。
- SupabaseBikeProfileRepository 支持创建、读取、列表、revision-CAS 更新和删除。
- SupabaseAnalysisRunRepository 支持 create/read/list/delete，不提供更新；使用稳定 keyset pagination，单测覆盖超过 500 条历史。
- Supabase JS Auth client 已用于邮箱注册/登录、会话恢复、Auth state change 和本机登出。
- IndexedDbAccountWorkspaceRepository 按 account ID 分区保存 Bike Profile、AnalysisRun、SyncMetadata、outbox 和 conflict records。
- 账户模式下本地修改、同步 metadata 和 immutable outbox payload 在同一 IndexedDB transaction 中提交；设备本机档案不会自动归属账号。
- AccountSyncCoordinator 通过用户主动点击 Sync now 触发：先拉取远端账户快照并 reconcile，再推送 ready outbox 操作；包括源车档案依赖排序、删除 tombstone、幂等恢复、session/account identity guard、有限指数退避和冲突持久化。
- 冲突 UI 会显示 unresolved 数量、实体 ID、原因和 base/observed remote revision，并保留两份原始 payload。Bike Profile 支持 Keep local / Keep remote / 字段级合并；合并结果必须通过完整 domain validation，再按 observed remote revision 排队。AnalysisRun 采用不可变远端保留 / 本地另存新 ID 策略。

**当前未完成的同步体验：**

- 没有后台 worker、应用启动自动同步、foreground timer 或 Supabase Realtime。
- Keep local / Keep remote / Bike Profile field merge 和 AnalysisRun safe-copy 用户冲突解决操作已实现；继续补充异常恢复与 UI 端到端覆盖。
- 已提交 npm v3 `package-lock.json`（175 个 package records，含根项目），`.nvmrc` 固定 Node 22.24.0；CI 固定 npm 10.9.9 并使用 `npm ci`，干净 GitHub runner 已验证通过。本机离线环境尚未独立执行 `npm ci`。PostgREST 和 Supabase Auth SDK 发出的网络请求均有默认 30 秒总时限，覆盖响应体读取；`getSession()` 的本地会话存储/SDK 调用过程本身未另设外层总时限。
- 没有托管 Supabase project 配置给公共 Pages 预览；公开站点当前仍显示 not configured，运行 device-only 模式。
- 尚无托管 Auth/Data API 两用户验收、生产备份/恢复、账户删除/完整导出闭环或目标网络延迟测量。

**该阶段历史验证：** [GitHub Actions Run #51270470857](https://github.com/Ellijiang/mtb-suspension-lab/actions/runs/51270470857) 在代码 commit `d21f89ba0b7aa607d641d803f375ca5e62c230f6` 全绿：185 unit tests / 25 files、17 Chromium E2E、typecheck、生产 build、2 pgTAP files / 36 assertions，以及 1 个本地 Auth + PostgREST 双账号集成测试。后续 P3-R 当前全量证据见本文件顶部的 Run #564。

### P3.2 安全验收

**本地数据库与 HTTP API 已验证：**
1. User A 不能读取、更新或删除 User B 的 Bike Profile/AnalysisRun。
2. 匿名用户没有私人表读写权限。
3. 伪造 owner_id 和引用另一个账号的 source_profile_id 会被拒绝。
4. Bike Profile revision 由数据库递增；使用旧 revision 的 compare-and-swap 不更新任何行。
5. AnalysisRun 即使由自身拥有者也不能 UPDATE。
6. 删除源 Bike Profile 不会删除对应 AnalysisRun 快照。
7. 两个临时 Auth 用户通过不同 JWT 调用真实 PostgREST API，确认 Auth → API gateway → RLS 整条本地链路有效。

**适配器单测已通过：**
1. REST 请求只包含 publishable key 和当前用户 JWT。
2. 无登录 session 时拒绝发送请求。
3. Bike Profile create/read/list/CAS update/delete 的行数据映射和 revision 行为经过 mock REST 单测。
4. AnalysisRun create/read/list/delete、重复 ID 拒绝和 create-only（不发 PATCH）经过 mock REST 单测。

**托管与用户体验仍需验证：**
1. 在托管候选项目中用两个正式测试账号、独立浏览器会话和 publishable key 复测 Auth/Data API 与 RLS。
2. 在托管环境验收 token refresh、登录确认邮件、密码重置、登出、会话过期和错误恢复。
3. **用户冲突解决界面（已实现）。** Keep local / Keep remote / field-by-field merge 适用于 Bike Profile；AnalysisRun 使用不可变远端保留 / 本地另存新 ID 的策略。继续验证断网、重载、重新登录与并发标签页恢复。
4. 完成账号完整导出、账号删除、备份、恢复和跨设备数据迁移验收。
5. 对网络断开、重复点击、浏览器崩溃、标签页并发等场景做端到端恢复测试；目前已有重试与幂等逻辑，但还不是完整生产灾备验收。
6. 如果启用标定照片，验证 Supabase Storage private bucket 的独立对象授权。
7. service-role/server secret 永不进入浏览器 bundle。
8. 在杭州目标网络上测试 DNS、TLS、登录、CRUD、导出和 p95 延迟，覆盖中国移动 5G 与固定宽带。
9. 仅在上述托管门槛通过后，才把 Pages 预览配置为可用的云端账户环境。

### P3.3 本地与云端行为

- 云端账号记录是用户跨设备访问的持久来源。
- IndexedDB 用作离线缓存、草稿和待同步操作。
- 已支持 device-local / private account partition 的数据隔离，账户模式显示 pending/synced/conflict 等状态。
- Sync now 是明确的人工操作；显示 pulling、push acknowledged、pending、conflict、blocked 和 transient failure 摘要。
- 冲突会被保留并显示原因；用户可选择 Keep local / Keep remote，或对 Bike Profile 逐字段合并；AnalysisRun 只能采用远端或另存本地副本。远端同版本 payload 不一致与远端缺失也会被记录为 conflict。
- 网络不可用时允许继续编辑本地草稿，但不能假报云端已保存。
- JSON 导出无论在线/离线都应有明确可用路径。

### P3 完成标准

- 两个独立测试账号完成互相隔离测试。
- 托管 Supabase 配置并通过 hosted two-account tests 后，账号登录才可跨浏览器/设备恢复自行车档案；本地 CLI POC 不算此项完成。
- 离线创建/编辑已可持久入队；恢复网络后由用户点击 Sync now 推送，冲突目前只能被保留并显示，人工解决选择仍待完成。
- 用户可以完整导出并重新导入自己的车型。
- 未通过安全测试前，不开放真实用户数据或公共分享。

---

## 7. P4 / 0.8.0-C — 真实车型数据与可信度系统

**目标：** 建立一套有质量等级的数据体系，而不是数量庞大但无法验证的车型列表。

### 数据收集优先级

1. 厂商 CAD、尺寸化技术图、维修手册、官方几何页面。
2. 厂商公开的悬架曲线和组件规格。
3. 有记录的实物测量。
4. 有尺度标定、误差说明的照片测量。
5. 第三方公开模型/论坛资料作为低置信度参考。
6. 推算/合成数据仅作研究或测试夹具。

### 首批样本建议

- COMMENCAL Meta SX V5：验证真实用户档案、尺码和组件资料；pivot 坐标未确认就保持未知。
- COMMENCAL Supreme DH V5.2：验证多尺码、几何 flip-chip 与四档 shock-anchor 等独立配置。
- Dartmoor Rocbird Trail 2024：测试厂家公开杠杆比曲线的对照和数字化误差记录。
- Jamis 3VO：测试曲线与多阶段渐进性数据的记录。
- 一份 Single Pivot 合成基准和一份 Four-bar 解析基准，用于数学测试，不冒充真实车型。

### P4 完成标准

- 每辆车明确列出已知、未知、官方、测量、推算和验证状态。
- 厂家曲线数字化数据保留来源、曲线读取方式和误差。
- “车型规格已确认”与“悬架坐标模型已验证”是两个不同状态。
- 至少有一辆用户车型完成从创建、保存、导出、再次导入到分析的全链路。

---

## 8. P5 / 0.9.0-A — 二维整车运动学演示

**目标：** 让用户直观看到自行车经过障碍时的前后悬架动作，同时保持计算诚实。

### 必须先解决的建模问题

现有后悬架 solver 的输出是车架坐标系内的机构姿态，并没有整车的地面位置、俯仰和前叉位姿。不能简单把后悬架 sweep 曲线贴到一个自行车图片上，就称为完整的“自行车通过障碍”。

因此演示原型必须先定义一个可重复的 whole-bike kinematic scenario：
- 自行车侧视地面坐标系和车架坐标系的变换。
- 前叉沿转向轴的行程轴线、前轮轴位置和前叉压缩量。
- 后悬架机构和后轮轴位置。
- 前后轮/地形输入的时间或空间关系。
- 车架平移/俯仰是预设输入还是由约束/动态方程求解。
- 轮胎外半径、轮地接触和障碍轮廓。

### 第一版模式：Kinematic Playback

- 使用同一 BikeProfile 和 SuspensionModel。
- 预设单个圆弧障碍、台阶和连续起伏。
- 显示自行车侧视场景、轮胎接触、前叉和后避震器的几何位姿。
- 可播放/暂停/重置/慢放/逐帧。
- 前后行程指示器与后轴/避震器曲线同步。
- 保存/导出当前演示场景与输入。
- 如果车轮路径/车架姿态由场景脚本预先指定，必须明确标记为 prescribed kinematic input。

**物理诚实规则：** 在纯 Kinematic Playback 中，改变弹簧或阻尼参数不会改变由预设几何路径决定的运动。弹簧/阻尼控件应禁用或放在 Dynamic 模式，不能生成虚假的响应变化。

### P5 完成标准

- 对同一车型、同一场景和同一输入，动画和数值曲线一致。
- 前后悬架分别有明确运动范围、方向和行程限制。
- 场景中的坐标/接触假设可检查。
- 桌面、iPad 和手机都能完成播放控制与基本数据查看。
- 所有未模拟的物理效应明确说明。

---

## 9. P6 / 0.9.0-B — 动态骑行模拟研究与原型

**目标：** 让弹簧、阻尼、质量、轮胎、速度和地形在有物理意义的模型中真正影响动态响应。

### 开发顺序

1. **前叉 quarter-car 子系统**：簧载/簧下等效质量、前叉力—行程、阻尼力—速度、轮胎径向刚度/阻尼和单轮地形输入。
2. **参数与数据识别**：使用公开研究曲线、实测力—位移/力—速度数据或明确的合成参考案例验证。
3. **后悬架子系统**：复用 kinematics Jacobian，将 shock force 映射到后轴/车架坐标；明确移动部件等效质量与惯量。
4. **前后耦合与车架俯仰**：在前后子系统单独验证后，加入簧上质量的垂向/俯仰自由度和前后轮依次遇到障碍的输入。
5. **数值积分和接触稳定性**：比较积分器、步长、能量/接触误差和极端输入；报告稳定边界。
6. **更复杂 rider / linkage / tire 模型**：仅在数据和验证用例充足时加入。

四自由度整车方案只是目前的候选，不是预设答案；必须经过自由度计数、方程推导、参数敏感性和参考测试后才能冻结。

### 模型输入要求

- 前叉和后避震器弹簧：优先实测 force-displacement 曲线；线性 coil 或简化空气弹簧必须标注假设。
- 阻尼：优先实测 force-velocity 曲线；仅有 click 数不能直接变成真实阻尼力系数。
- 轮胎：使用有来源的径向刚度/阻尼或明确简化参数；单边轮地接触不可产生拉力。
- 车辆和车手：记录簧载/簧下等效质量、重心、俯仰惯量及其来源。
- 地形：可重复的轮廓函数、障碍尺寸和通过速度。
- 输出：车架垂向/俯仰、前后行程、前后轮接触力、避震器速度和弹簧/阻尼力随时间变化。

### P6 完成标准

- 至少一个前叉/轮胎参考案例通过独立验证。
- 动态模型有完整方程、参数单位、初始条件和边界条件文档。
- 数值积分稳定性和敏感性报告完成。
- 参数变化产生的运动变化来自物理求解器而非 UI 插值。
- 简化模型明确显示假设和适用范围；未验证参数不生成“真实骑感”结论。

---

## 10. 横向工作流：UI、移动端和中文

从 0.7.x 到 1.0 持续执行。

### UI / UX

- 延续浅色、专业、克制的视觉系统。
- 桌面：导航/模型树、中央可缩放画布、属性检查器、底部曲线与时间轴。
- 移动：单主画布，模型树/参数/曲线用抽屉或底部面板；不压缩三栏。
- 新手模式显示关键字段和解释；专业模式显示精确坐标、拓扑、来源、误差和 solver diagnostics。
- 统一空状态、保存状态、校验状态、错误提示和撤销/恢复。

### 触屏与浏览器

- 统一 Pointer Events；明确画布平移、缩放、节点拖动和页面滚动的手势规则。
- 数字输入始终作为拖动编辑的精确替代方式。
- iPhone Safari、iPadOS Safari、Desktop Chrome/Firefox/WebKit 进行设备/浏览器验收。
- Playwright viewport 测试和真实设备测试分开记录。

### 简体中文

建立单一术语表及集中 UI 字符串资源。
- 杠杆比与运动比必须展示公式定义，避免只写 LR/MR。
- 前叉行程与后避震器行程、后轮行程分开。
- 簧载质量/簧下质量、车架坐标系/地面坐标系、运动学演示/动态模拟严格区分。
- 诊断、帮助、图表轴标签和导出文件同步本地化。
- 未来增加英文时复用同一术语 ID，不从组件中散落硬编码文本。

---

## 11. 版本、分支与交付纪律

- 0.7.x 可靠性收尾在独立分支完成，验收后再决定如何合入后续主线。
- 0.8.0 从稳定基线创建独立开发分支；Bike Schema、Account POC、Garage UI 可使用短期 feature branches。
- 0.9.0 Demo 与 Dynamics 使用独立 feature branches，防止把实验物理模型混进稳定车库分支。
- 每次 schema 变化必须有 migration 与 fixture。
- 每次 solver 变化必须有数学回归与独立 oracle。
- 每次云端权限变化必须有双账号安全测试。
- 每次交互功能必须有桌面和移动 QA。
- 每个研究结论必须区分官方事实、第三方说法、推断和工程假设。
- 每次阶段完成更新 README、Roadmap、Implementation Status 和相关技术规格。
- main 不会自动合并；版本发布、PR 合并和破坏性数据迁移均需单独审查。

## 12. 风险登记与应对

| 风险 | 影响 | 应对 |
|---|---|---|
| 过度通用化机构 schema | 延误车库、增加 solver 复杂度 | 通用数据描述 + 当前已验证的专用 solver adapter |
| 旧项目迁移改变坐标含义 | 历史分析结果错误 | 旧 schema 独立读取、原始备份、迁移报告和 round-trip tests |
| 云端权限错误 | 用户私人车型泄露/串号 | 后端 RLS/权限策略、双账号测试、拒绝匿名访问 |
| 车型 pivot 数据缺失 | 真实车型不能立即计算 | 允许部分档案，明确 unknown 和 provenance |
| 图片测量误差 | 计算结果看似精确但不真实 | 标定流程、第二尺度检查、不确定度和等级标签 |
| 动态模拟缺少 damping/tire 数据 | 物理结果不可信 | 先做子系统、参数敏感性和公开/实测验证 |
| 动画把预设输入伪装成物理响应 | 用户误解功能能力 | 模式分离、输入/模型假设可见 |
| 移动端拖动/滚动冲突 | 车库和编辑器难以使用 | Pointer Events、触控目标、真实 Safari 测试 |
| 一次性大改 App.tsx | 回归和维护风险 | 随功能增量拆分 feature/domain，不做无验收的大重写 |

## 13. 下一步立即执行的工作

P2 Bike Garage / AnalysisRun 与 P3 账户分区缓存、Supabase Auth 接入、持久 outbox、手动 pull/push、冲突解决与历史浏览已进入代码并通过本地 CI。当前切片已验证数据隔离、版本冲突保护、不可变快照、拓扑/尺码坐标系切换、本地双账号 RLS，以及冲突处理事务、字段合并验证和历史保留。下一节点继续聚焦 **P3 Sync Reliability（同步可靠性）**：断网、刷新、重新登录、重复执行与并发标签页的恢复验收。

### P3-R — 同步可靠性与冲突解决

1. **锁定依赖安装（CI 已完成）。** 已提交 npm v3 `package-lock.json`，以 `.nvmrc` 固定 Node 22.24.0，GitHub Actions 固定 npm 10.9.9 并切换为 `npm ci`；最新干净 runner 的安装、typecheck、208 项单测（26 个文件）、构建和 17 项标准 Chromium E2E 均通过。本机离线环境尚未独立执行 `npm ci`，因此不声称本机复现已完成。
2. **远端请求期限与传输故障归类（HTTP 层已完成）。** PostgREST 和 Supabase Auth SDK 网络请求均有默认 30 秒总时限，覆盖 fetch 与响应体读取；超时会 abort，fetch/body-stream 故障归入可恢复传输错误，Auth SDK 提供的 AbortSignal 会向底层传递。测试覆盖 headers/body 卡住、主动 abort、外部取消、非法 timeout 配置、响应状态/headers/body 保留，以及原有 HTTP 错误/成功响应。`getSession()` 外层本地存储和 SDK 调用本身没有另设 Promise 总时限。
3. **Auth session 失败处理（网络层已完成）。** pull 前网络失败按 transient 报告；push 前 transient refresh 错误会持久化当前 outbox 操作的重试时间并停止本轮发送；HTTP 401 和可识别的 invalid/reused refresh-token HTTP 400 会提示重新登录且不改动队列。Auth SDK 网络请求具有与 PostgREST 相同的 30 秒总时限，覆盖响应体读取并传播 SDK 提供的 AbortSignal。`getSession()` 外层本地存储/SDK 执行没有额外 Promise 期限。
4. **基础冲突处理（已实现并通过 CI）。** Bike Profile 支持明确选择 Keep local / Keep remote；Keep local 使用捕获的远端 revision 作为 CAS 基准，远端版本缺失时不允许 Keep remote。AnalysisRun 不可变：Keep remote 采用远端快照；Keep local 保留远端原 ID，并把本地快照另存为新 ID。实体、metadata、outbox 和解决历史在单个 IndexedDB 事务中更新，已解决冲突不会再进入未解决列表。测试覆盖两类实体、远端缺失、原 outbox 替换、冲突历史和账号隔离。
5. **Bike Profile 字段级合并与解决历史（已实现）。** 普通对象字段递归比较、数组整体选择；所有差异必须显式选择，合并后执行完整 domain validation，再按观察到的远端 revision 排队。账户面板提供已解决记录浏览和原始 JSON 导出。AnalysisRun 仍禁止字段合并。
6. **本地浏览器恢复、跨标签账号隔离与崩溃后数据恢复（已通过 Run #602）。** 8 条 Chromium + disposable local Supabase E2E 已覆盖 UI 注册、PostgREST 断网、离线刷新、重新登录、同账号新浏览器恢复、第二账号隔离、同源双标签 Sync now 互斥、账号 A/B 状态广播、HTTP 201 已提交但响应丢失后的 outbox 重试、完整持久浏览器 profile 正常关闭/重启恢复、IndexedDB 升级后的旧标签刷新提示，以及 Linux Chromium 进程组 `SIGKILL` 后用同一 profile 重启并重新登录，恢复原 Bike Profile/outbox，重试后远端只保留一条记录。该硬终止测试证明业务数据可在重新登录后恢复，不证明 Auth localStorage session 会自动恢复。215 项单测也覆盖 blocked upgrade 请求延迟成功、旧仓库 versionchange 后停止使用旧连接并保留 Bike Profile/outbox。剩余仍需验证：OS 崩溃/断电/存储损坏、真实 iOS Safari/Firefox/WebKit、hosted Supabase 与目标网络。

### P3-R 验收门槛

- 干净 GitHub Actions runner 已用固定 Node/npm 与同一 `package-lock.json` 成功执行 `npm ci`；本地机器复现仍待在有网络的开发环境单独验收。
- PostgREST 和 Supabase Auth SDK 的远端 HTTP 请求均有明确上限；超时分类为可恢复错误，队列与本地数据完整保留。`getSession()` 外层非网络工作另作验证。
- 已实现的 Profile Keep local / Keep remote 能维持 revision-CAS 语义；AnalysisRun 冲突解决不会改变远端原 ID 下的不可变快照内容。
- 双账号隔离、RLS、迁移、2 pgTAP 文件 / 36 断言、1 个 Auth/PostgREST HTTP 集成测试、215 单元测试、17 标准浏览器 E2E 和 8 个认证恢复浏览器 E2E
- 字段级合并、历史浏览、断网/刷新/重新登录、同源多标签互斥、账号切换隔离、远端已提交但客户端响应丢失后的恢复、完整浏览器 profile 关闭/重启、Linux Chromium `SIGKILL` 后重新登录恢复业务数据与 IndexedDB versionchange 通知均已通过 CI。托管 Supabase 双账号、生产备份恢复、OS 崩溃/断电/存储损坏和目标网络验收仍开放；本地 CI 不等同于托管生产验收。

### 后续独立验收（不属于本轮本地 CI 通过的范围）

- 配置托管 Supabase 项目后，执行托管 Auth/Data API 双账号权限验收、账号导出/删除、备份恢复演练；在目标网络测 DNS、TLS 与 CRUD p95。
- 在真实 iPhone Safari / iPadOS Safari 与桌面浏览器矩阵中验收触控、几何编辑、图表和滚动。
- 上述托管与真实设备验收完成前，公开 Pages 预览继续保持 device-only；不宣传跨设备云同步已经可用。

**本阶段边界：** 不新增机构求解器、前叉模型、动态整车模拟、Setup Advisor 或 UI 全面翻新。应用级多标签页与正常浏览器 profile 重启恢复已通过本地真实浏览器测试；下一切片转向 hosted backend/区域比较、托管双账号安全、导出/删除/备份恢复与杭州目标网络测量，同时安排强制崩溃场景和真实 Safari 设备 QA。只有 P3 的托管验收门槛通过后，才进入 P4 车型数据与 0.9.0 演示开发。

任何阶段都不能把本地 POC、mock repository 单测或 Chromium 视口测试描述成生产云同步/真实设备验收。


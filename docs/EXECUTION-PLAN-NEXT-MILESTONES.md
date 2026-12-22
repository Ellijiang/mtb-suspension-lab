# MTB Suspension Lab — 下一阶段执行计划

**制定日期：** 2026-12-23  
**计划状态：** P2 本地车库/分析工作流已通过 CI；P3 本地 Supabase DB、Auth/API 双账号 POC 已通过；云端仓储适配器已实现并单测，UI 登录/同步尚未接入  
**当前执行分支：** 0.8.0-domain-foundation  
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

### 已经实现并通过 CI 的内容

- React + TypeScript + Vite 工程基础。
- 独立 Single Pivot 和初始 Planar Four-bar 求解器。
- 后轴轨迹、避震器长度/压缩量、垂直杠杆比、路径运动比和瞬时中心。
- 交互式机构图、参数输入和 SVG 节点拖动。
- Bike Profile v1 领域模型、运行时校验、JSON Schema、JSON 导入/导出。
- Bike Garage 本地 UI：多车建档、尺码、身份/几何资料编辑、导入/导出和删除。
- Suspension Setup：Single Pivot 与当前 Four-bar coupler-axle 几何录入，支持配置到现有求解器。
- AnalysisRun v1 不可变快照、独立 JSON Schema、IndexedDB 历史和 JSON 导出。
- Supabase 本地数据库 migration、36 项 pgTAP 权限断言、双 Auth 用户 + PostgREST HTTP 验证。
- Supabase PostgREST client、结构化 Auth session provider、Bike Profile revision-CAS repository、AnalysisRun create-only repository；尚未连接 UI。
- 最新完全通过的 CI Run #284（ID `51118428911`），commit `9fbef04b62b8034a5b9bf16d1dd6828cd6e30d41`：TypeScript、109 项单元测试（16 files）、生产构建、10 项 Chromium E2E、本地 Supabase migration、36 项 pgTAP 断言和双账号 Auth/PostgREST API 测试均通过；Ajv draft 2020-12 完整 Schema 验证与 sync domain contract tests 均已纳入该次测试。

### 当前明确缺口

- 没有托管 Supabase 项目、生产登录 UI 或账号会话生命周期接入。
- Supabase 云端仓储虽然已实现并单测，但尚未接入 Bike Garage；当前实际运行仍只使用 IndexedDB。
- 没有离线 outbox、冲突解决、跨设备增量同步、账号导出/删除和生产备份恢复流程。
- 没有在托管 Data API 上进行双账号安全验收，也未完成杭州目标网络 DNS/TLS/登录/CRUD p95 测量或地区决策。
- 当前四连杆后轴点仍固定建模在 coupler；不能宣称为任意四连杆/六连杆通用求解器。
- 没有完整前叉/前悬架模型、地面坐标整车姿态或地形接触求解。
- 没有经过验证的车手/整车时域动态模拟。
- 没有已验证的 COMMENCAL OEM linkage pivot 坐标模型。
- 真实 iPhone Safari、iPadOS Safari 触控和完整桌面浏览器矩阵尚未验收。

**当前 CI 基线：** 最新完全通过的 Run #284（ID `51118428911`），commit `9fbef04b62b8034a5b9bf16d1dd6828cd6e30d41`：typecheck、109 unit tests（16 files）、production build、10 Chromium E2E、2 pgTAP files / 36 assertions、1 个本地 Auth/PostgREST 双账号集成测试全部通过。Ajv draft 2020-12 schema tests 覆盖 Single Pivot/Four-bar Bike Profile 与 AnalysisRun 分支；sync tests 覆盖账号隔离 metadata 与 outbox payload contract。浏览器测试的 390px 检查不等于真实 iPhone/iPad Safari 验收。

### 0.8.0 domain foundation — implemented local workflow

The following source is committed on `0.8.0-domain-foundation`:

- BikeProfileDocument v1 domain contract, runtime validator and portable JSON Schema.
- Multiple frame sizes, per-size coordinate systems, configurations, components, suspension topology and per-field geometry provenance.
- A working local Bike Garage UI: create/edit multiple bikes, add frame sizes, inspect geometry, import/export JSON and revision-protected deletion.
- Suspension Setup editor for the implemented Single Pivot and current Four-bar coupler-axle adapter. Coordinates and shock stroke entered by the user are explicitly marked unverified.
- A profile-to-solver adapter that refuses unsupported topologies, unknown shock stroke and non-top-out references.
- Immutable AnalysisRun v1 snapshots with complete input, source profile revision, metric definitions, exact 40-character Git SHA, outputs and diagnostics.
- AnalysisRun JSON Schema, validated import/export, local create-only IndexedDB repository, history view and `.analysis.json` download.
- ProjectDocument v1 migration to an independent StandaloneStudy with retained source snapshot.
- Backend ADR recommending Supabase as the first proof-of-concept candidate; no production cloud backend is provisioned.

**Verified:** GitHub Actions Run #203 (ID `51101997425`) passed on commit `a948c35e436619bd582c644e58a512a460fa91fc`: TypeScript typecheck, 81 unit tests, production build with exact source revision and 10 Chromium E2E tests. E2E includes bike creation/edit/import/export, suspension model creation, actual solver execution, AnalysisRun save/export and a 390px responsive viewport check.

**Still open:** account authentication/cloud storage, two-account RLS and anonymous-denial tests, conflict-aware cross-device sync, backup/restore and account export/delete, target-network latency POC, validated OEM suspension coordinates, physical iOS Safari QA, full fork/ground-frame/tyre contact modelling and dynamic whole-bike simulation. A Chromium viewport check is not a substitute for physical iPhone/iPad testing.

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

**当前研究结论：** Supabase 仍是首个生产候选，但没有完成生产选型。Appwrite 与 Firebase 保留为对照；本地 POC 通过并不自动代表应购买或部署 Supabase 托管服务。

**已完成的本地 POC：**

- Supabase CLI v3 + PostgreSQL 17 本地栈，配置与数据库迁移已提交到 `supabase/`。
- Bike Profile 存为单个版本化 JSONB 聚合，owner/revision/search fields 由关系列管理。
- AnalysisRun 独立存储，不设置 source profile 外键，以便车辆删除后分析快照仍存在。
- Bike Profile 更新使用服务端 revision trigger；客户端按预期 revision 做 compare-and-swap。
- AnalysisRun 为 create-only：拥有者可 SELECT/DELETE，但没有 UPDATE grant 或 UPDATE policy。
- AnalysisRun 写入时由 RLS policy 检查 source_profile_id 是否属于当前用户。
- pgTAP 覆盖匿名用户、两个独立 JWT subject、owner_id/source parent 篡改、stale revision 和历史记录保留。
- 双账号本地 Auth + PostgREST 测试会创建两个临时 Auth 用户，分别登录获取 JWT，直接通过 REST API 测试真实用户权限。

**应用适配器已实现（但尚未接入 UI）：**

- `SupabaseRestClient`：只使用 publishable key + 当前用户 access token；不包含 service-role 或 admin 能力。
- `SupabaseBikeProfileRepository`：实现现有 `BikeProfileRepository`，包含创建、读取、列表、revision compare-and-swap 更新和 revision 保护删除。
- `SupabaseAnalysisRunRepository`：实现现有 `AnalysisRunRepository`，只创建、读取、按 profile 筛选列表和删除，不提供更新。
- session 由 `SupabaseSessionProvider` 注入。真实 Auth SDK/session refresh、登录 UI、云端/本地切换和离线 outbox 仍未实现。
- 两个仓储适配器有独立单元测试；这些测试模拟 PostgREST 响应。实际 Auth/PostgREST HTTP 安全则由单独的 CI 集成脚本验证。

**Sync domain contract 已实现并通过 CI（不代表 sync 已落地）：**

- `src/domain/sync.ts` 定义按 account/entity namespace 区分的 SyncMetadata 和 SyncOutboxOperation。
- Profile outbox 保存 payload snapshot、local revision 和 base remote revision；创建与更新沿用 null/positive remote revision 语义；删除必须携带最后已知 remote revision。
- AnalysisRun outbox 只允许 create/delete，快照不可变且无本地/远端 revision。
- 未认领本地档案的 accountId 必须为 null、状态只能 local-only，不能登录时悄悄归到当前账号。
- Runtime validator 拒绝错误的文档版本、非法 payload、ID 不匹配和不可能的 revision/state 组合。
- 当前只是领域契约与纯函数校验；没有 sync metadata/outbox IndexedDB store、原子 enqueue、重试调度、分页拉取、同步 planner 或冲突 UI。

**最新验证：** GitHub Actions Run #284（ID `51118428911`）全绿：109 unit tests / 16 files、10 Chromium E2E、production build、migration、2 pgTAP files / 36 assertions、1 个本地 Auth + PostgREST 双账号集成测试。Ajv draft 2020-12 完整 schema validation 和 sync domain tests 均包含在本次 run。

**未完成：** 这仍然是本地 Supabase CLI 环境，不是托管项目或用户账号功能。仍需实现持久 sync metadata/outbox、原子写入、断网恢复、分页、冲突保留/人工解决，以及在托管候选项目中复测 Auth/Data API 权限、备份恢复和杭州目标网络表现。是否把 Supabase 作为生产服务仍需根据 Supabase/Appwrite/Firebase 的 region/latency 比较再决定。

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

**托管服务仍需验证：**
1. 在托管候选项目中用两个正式测试账号、独立浏览器会话和 public/publishable key 复测 Data API。
2. 直接 HTTP 篡改 ID/owner/source profile，确认接口拒绝或返回空结果。
3. 将云端仓储接入 UI 后，验证登录、刷新 token、登出和会话过期。
4. 实现并测试 IndexedDB 离线 outbox、上传/下载增量同步、revision 冲突解决和断网恢复。
5. 导出仅包含当前用户拥有的数据；验证账号删除、备份、恢复。
6. 并发编辑在真实 API 层返回明确 revision conflict。
7. 如果启用标定照片，验证 Storage private bucket 的独立对象授权。
8. service-role/server secret 永不进入浏览器 bundle。
9. 在杭州目标网络上测试 DNS、TLS、登录、CRUD、导出和 p95 延迟，覆盖中国移动 5G 与固定宽带。

### P3.3 本地与云端行为

- 云端账号记录是用户跨设备访问的持久来源。
- IndexedDB 用作离线缓存、草稿和待同步操作。
- 显示 Local only / Syncing / Synced / Conflict / Error 等真实状态。
- 明确离线创建、离线编辑、断线恢复和冲突解决流程。
- 网络不可用时允许继续编辑本地草稿，但不能假报云端已保存。
- JSON 导出无论在线/离线都应有明确可用路径。

### P3 完成标准

- 两个独立测试账号完成互相隔离测试。
- 账号登录后可跨浏览器/设备恢复自己的自行车档案。
- 离线创建/编辑后恢复网络可同步或给出明确冲突解决选择。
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

P2 本地车库与分析已通过 CI；P3 已有本地数据库/Auth/API 安全 POC 和独立云仓储适配器。后续按以下顺序推进，不能跳过数据安全和离线同步契约：

1. **完成适配器回归：** 验证 Auth session provider、PostgREST client、Bike Profile revision-CAS repository 和 create-only AnalysisRun repository；运行完整应用 + local Supabase security CI。
2. **确定同步契约：** 依据 [ADR-0002 Local-first Sync](ADR-0002-LOCAL-FIRST-SYNC.md)，设计 account-partitioned IndexedDB、sync metadata、outbox、tombstone、分页和冲突状态；本地数据不得在登录后自动归属到当前用户。
3. **实现会话与云端切换：** 接入官方 Supabase Auth SDK 的 session refresh 生命周期；保持 session provider 依赖注入；在 auth UI 完成前，Bike Garage 继续使用 IndexedDB。
4. **实现离线 outbox 和冲突处理：** Profile 使用 remoteRevision CAS；AnalysisRun create-only；本地/云端版本不一致时保留两份数据并要求用户选择，不使用几何数据 last-write-wins。
5. **托管环境验证后才启用云功能：** 对比 Supabase/Appwrite、选定部署地区、测试托管 Auth/Data API 双账号、备份/恢复、账号导出/删除，并在杭州中国移动 5G 和固定宽带测 DNS/TLS/CRUD p95。
6. **完成真实移动设备 QA：** iPhone Safari、iPadOS Safari 触控；Chromium viewport 仅作为自动化补充。

任何阶段都不能把本地 POC、mock repository 单测或 Chromium 视口测试描述成生产云同步/真实设备验收。


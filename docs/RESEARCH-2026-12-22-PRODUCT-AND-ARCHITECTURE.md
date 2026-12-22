# MTB Suspension Lab — 第一轮产品与工程研究报告

**研究日期：** 2026-12-22（Asia/Shanghai）  
**目标分支：** `0.7.0-engineering-foundation`  
**研究范围：** 当前工程审计、同类产品对标、自行车数据模型、账号/个人车库、二维悬架动态模拟的初步可行性。  
**状态：** 第一轮研究记录；不是最终技术规格，也未开始应用代码改造。

---

## 1. 执行摘要

第一轮研究支持以下方向：

1. **先建立独立的 Bike Profile 数据领域模型，不要把自行车档案继续塞进当前的 `ProjectDocument`。** 一辆自行车应拥有多个车架尺码、配置和悬架模型；运动学分析应保存独立的、不可变的输入快照。
2. **把悬架“演示”明确分成运动学播放和物理动态响应两种模式。** 现有求解器能支持前者的基础；后者还需要车辆质量、前后悬架力学特性、轮胎接触和地形输入等模型。
3. **建立可扩展的机构拓扑表达，但只开放当前已验证的求解器能力。** 数据可以容纳以后新增机构，不代表第一版就要支持六连杆、滑轨或三维机构。
4. **第一版个人车库应该同时具备私有保存和可移植导出。** 账号云端存储、公开分享和论坛是不同的权限层，不能混为一个功能。
5. **优先考虑逐字段记录数据来源与不确定度。** 厂商公布的车架尺寸、用户量测的铰点和照片推算的坐标，可信度不是同一等级。

当前建议的工作顺序：完成现有引擎可靠性收尾 → 定义 Bike Profile 数据契约 → 实现本地个人车库与 JSON 导入导出 → 引入真实车型资料与标定流程 → 开发运动学演示 → 再推进经验证的动态响应模型。

## 2. 当前仓库审计

审计对象为远程分支 `0.7.0-engineering-foundation` 的实际文件，不把路线图中计划的功能误报为已实现。

### 2.1 已经存在的工程能力

- React + TypeScript + Vite 应用骨架。
- 独立于 React 的单转点求解器。
- 初始平面四连杆求解器，显式装配分支、闭环约束、解析导数和 Toggle / 不可达状态诊断。
- 后避震器移动安装点可放在 crank / coupler / rocker 三种杆件；当前四连杆模型的后轴点固定定义为 coupler 局部点。
- 后轴轨迹、减震器眼到眼长度与压缩量、垂直杠杆比、路径运动比、瞬时中心读数和曲线。
- 四连杆 SVG 几何编辑及数字参数输入。
- IndexedDB 本地保存层。
- 32 项单元测试和 5 项 Chromium Playwright E2E 测试；已核对代码提交与最新文档提交对应的 CI 均为成功。

### 2.2 已实现与仅有接口/计划的差异

| 领域 | 当前实际状态 | 对下一阶段的影响 |
|---|---|---|
| Bike Profile | 尚无正式领域对象 | 必须新增，不能把现有 ProjectDocument 直接改名为 Bike |
| 整车几何 | 当前演示机构没有完整车架几何、轮组/前叉组件模型 | Geometry Lab 需要独立建模 |
| 悬架结构 | 只有单转点与初始四连杆两种专用模型 | 需要稳定的拓扑抽象和 solver adapter |
| 前悬架 | 没有真实前叉模型 | 完整整车演示前需要补齐 |
| 数据来源 | ProjectDocument 不含逐字段来源、不确定度或测量状态 | 真实车型库不可直接建立在当前 schema 上 |
| 项目保存 UI | 存储类已有 list/get/delete，但 App 的 Save/Load 固定使用 `active-project` | 多项目管理主要缺 UI、命名与工作流，但数据领域仍需重构 |
| 数据版本 | ProjectDocument `schemaVersion: 1`；IndexedDB 数据库版本也是 1 | 必须区分文件 schema 版本、数据库迁移版本和求解器版本 |
| 应用结构 | 当前主要交互集中于大型 `App.tsx` 和样式文件 | 增加车库、几何、模拟器前应逐步按 feature/domain 拆分 |

### 2.3 最重要的工程结论

当前 `ProjectDocument` 保存的是一个运动学工作区：身份、时间、机构类型、扫描角和求解器模型。它不是完整自行车档案。

当前 IndexedDB 类已经具备多个记录的底层 list/get/delete 能力；但是 App UI 仍只读写固定 ID `active-project`。因此“多项目”并非完全没有任何存储基础，但“个人自行车车库”并没有完成。

现有数学引擎可以保留为专用求解器，不应将其视为未来所有悬架机构的通用模型。尤其当前四连杆后轴点固定在 coupler，尚不能表达所有后轴所在杆件的机构布局；也没有前叉、完整车架和整车姿态模型。

### 2.4 技术规格与实现必须分开管理

当前技术规格已经提出 `BikeProfile`、`SuspensionConfiguration`、`AnalysisRun`、统一坐标系和拓扑图等架构概念。这些是有价值的设计材料，但目前主要是文档规范，不等于对应代码已经存在。

后续验收必须以“代码 + 测试 + CI + 文档”为依据。

## 3. 同类工具研究

### 3.1 对标矩阵

| 工具 | 主要定位 | 值得研究的做法 | 对本项目的启发 |
|---|---|---|---|
| Linkage X3 | 2D 悬架机构建模与分析 | 模板起步、照片底图、拖拽和数值编辑、前叉与后悬架、弹簧曲线、结果导出、车型共享库 | 几何录入不能只有空白坐标表；应允许模板和图片标定 |
| syn Linkage Designer | 浏览器/桌面悬架设计与分析 | 几何表、机构连接、运动学点、避震器分层；多尺码、多个配置、Private/Public/Team 数据库；JSON、CSV 和 Linkage 文件导入 | 把车架几何、机构拓扑、组件、个人库和团队/公开权限分离 |
| Kinema | 面向 MTB 的桌面悬架运动学软件 | 四步车型创建向导、前后悬架和前叉、flip-chip 配置、照片追踪、版本历史、JSON 文件、私人云备份和社区库 | 创建向导、版本化车型、独立前叉模型和私有/公开边界都值得借鉴 |
| BikeCAD | 参数化整车几何与车架 CAD | 参数化几何、用户自定义尺寸、照片反向测量、在线设计保存、尺寸图和多格式导出 | Geometry Lab 应当是正式模块，而不是 Kinematics 页面的几个附属参数 |

### 3.2 Linkage X3

官方介绍列出的能力包括：从单转点到六连杆的平面悬架分析、前叉移动模拟、可编辑模板、照片底图、鼠标拖拽与数值输入、弹簧/避震器参数、曲线对比和结果动画/文件导出。其网站另有用户扩展的车型共享库。

官方 FAQ 对照片建模提出了关键限制：照片应尽可能正侧面、相机轴线垂直于车架平面，并减少透视与桶形畸变；模板可作为另一种起点。其文档也提醒实际产品可能与模型不完全一致。

**借鉴：** 模板、照片底图、标定尺度、精确输入、图形编辑和可分享数据的完整工作流。

**限制：** 不能把输出动画文件等同于经力学验证的时域车辆动态仿真；需要进一步确认具体模拟定义和输入假设。

### 3.3 syn Linkage Designer

官方文档把一个 bike model 拆成几何表、linkage setup、kinematic points 和 shock；并允许关联 drivetrain。每个数据记录使用品牌、年份、车型名称和版本标识；公共、私人和团队数据分开管理。

它支持每辆车多个尺码，并把几何表中输入尺寸与派生尺寸区分；铰点和组件可以挂接到不同刚体。用户可从厂商产品页、几何截图、图片或已有 Linkage X3 文件开始。模型文件可导出为 `.syn`，并支持 JSON 与 CSV 数据交换。

前后悬架/弹簧方面，它区分简单线性 coil 与实测 force–displacement 曲线；轮端力和轮端刚度从弹簧曲线及杠杆关系推导。官方文档明确指出，实测弹簧曲线可按垫片配置存储。

**借鉴：** 一个车型记录不是一张表；必须有尺码、配置、组件、机构点和分析结果之间的结构化关系。输入几何和派生几何也应该明确分离。

**工程边界：** 简单弹簧曲线和轮端力分析仍不自动构成“车轮通过障碍时的完整时域响应模拟”。

### 3.4 Kinema

官网当前页面标注版本为 v0.5.3，定位为桌面端 MTB 悬架运动学工具。其公开资料描述了前后悬架与前叉共同分析、单转点/四连杆/六连杆、可拖动的比例图、照片追踪、多尺码/flip-chip 配置、JSON 本地文件、私人云备份、版本历史和用户社区库。

其创建向导包含车型基本信息、悬架模板、车架几何和组件配置。文件文档列出 JSON 等本地文件，以及其他工具的导入路径。

**借鉴：** 引导式创建、前后悬架的整车视图、fork 作为独立且可复用的模型、语义化版本和用户自有文件。

**注意：** 官网描述的是运动学分析与分享；不能仅凭产品宣传中的 “simulate” 字样认定它实现了地形冲击下的真实时域动力学模型。

### 3.5 BikeCAD

BikeCAD 更偏向车架几何与参数化 CAD，而不是完整 MTB 悬架动态分析。官方资料支持自定义尺寸、照片反向建模、绘制尺寸图、多格式导出、在线设计保存和账号权限。

**借鉴：** Geometry Lab 应该有自己的参数化模型、输入尺寸与计算尺寸区分、完整几何视图和可导出工程数据。

### 3.6 竞品综合结论

值得学习的共性不是某个特定界面，而是以下数据/工作流：

1. 从模板或已有车型开始，而不是强迫用户从零输入全部点位。
2. 同时支持图片底图、尺度标定、数值坐标和拖拽编辑。
3. 车型身份、尺码、几何、悬架连接、组件、配置和分析结果彼此分离。
4. 多配置与版本历史是正式数据能力，不是复制文件的临时办法。
5. Private、Team、Public 权限必须有明确边界。
6. 本地文件和标准化导出能够让用户带走数据。
7. 公开车型库只能作为参考入口；用户上传数据不自动等于官方验证数据。

我们可以借鉴公开功能设计、数据组织概念和可公开验证的数学方法；不复制受保护代码、素材、付费数据或他人的专有文件结构。

## 4. 统一自行车数据模型：第一版架构候选

这是一份研究用的领域模型草案，需要在下一轮技术规格中细化。

### 4.1 建议的领域实体

```text
BikeProfile
  ├── BikeIdentity
  │     ├── Brand / Model / Model Year / Category
  │     └── Description / Images / External References
  ├── FramePlatform
  │     ├── FrameSizes[]
  │     │     └── FrameGeometry
  │     └── SuspensionConfigurations[]
  │           ├── RearSuspensionModel
  │           ├── FrontSuspensionModel
  │           └── FlipChip / Linkage / Wheel Configurations
  ├── ComponentInstances[]
  │     ├── Fork
  │     ├── RearShock
  │     ├── Wheels / Tyres
  │     └── Other Components
  ├── DataSources / GeometryMeasurements
  └── VersionHistory

AnalysisRun
  ├── BikeProfile ID (optional)
  ├── Configuration ID (optional)
  ├── Immutable Input Snapshot
  ├── Solver ID + Solver Version
  ├── Metric Definition Versions
  ├── Results / Curves
  └── Diagnostics / Validation Report

StandaloneStudy
  └── Can exist without a BikeProfile
```

### 4.2 为什么必须分开 BikeProfile 和 AnalysisRun

同一辆车可能有多个尺码、不同前叉长度、不同轮径、flip-chip 状态和避震器配置。一次分析则应记录“本次到底使用了哪组数据、哪个求解器版本和哪些参数”。

如果把分析结果直接写回车型主档，改了铰点或组件就会破坏旧结果的可复现性。

建议：
- BikeProfile 存车型事实和当前配置。
- AnalysisRun 存一次计算所使用的不可变快照。
- 独立教学/实验模型可以不绑定真实车型。
- 历史分析不因当前车型被修改而悄悄改变。

### 4.3 机构拓扑应采用“通用数据表达 + 专用求解器”

未来模型的通用表达建议包含：
- Rigid Bodies：固定车架与运动刚体。
- Joints：Revolute（转动副）、Prismatic（移动副）等约束。
- Attachments：后轴、减震器两端、前后轮轴、BB、制动点等命名点及其所属刚体。
- Input Coordinates：独立输入自由度、参考位姿和有效范围。
- Solver Compatibility：该模型当前能否由已有求解器计算。

初版只承诺求解已实现并测试的单转点和四连杆子集。其他拓扑可以作为未来数据结构的扩展，但不能让界面接受后就假称能正确求解。

### 4.4 尺码与配置

- 车型平台（Platform）代表同一代车架设计。
- FrameSize 保存各尺码的几何尺寸。
- Geometry Configuration 保存轮径、前叉长度、flip-chip、后下叉/几何调整等变化。
- Suspension Configuration 保存对应悬架机构和点位。
- 允许尺码间共享基础机构几何，但必须支持单一尺码覆盖点位；不可假定所有尺码的铰点绝对相同。

### 4.5 坐标与单位规范

建议延续技术规格中的约定：
- 平面侧视坐标，单位 mm。
- +X 指向前轮，+Y 向上。
- BB 中心作为默认原点。
- 悬架参考姿态默认为全伸展 / top-out。
- 角度内部用 rad，用户界面可显示 deg。
- 后悬架运动学结果明确标记为 frame-relative；除非有整车姿态和前叉模型，不得称为 ground/world reference。

任何输入几何都必须带坐标系标识。迁移旧数据时明确转换旧轴向、原点与分支方向，不允许静默 reinterpret。

### 4.6 数据来源和不确定度必须到字段/点位级

推荐每个重要数据值或每个关键点位具有独立 provenance：

- `sourceType`：Manufacturer / DirectMeasurement / ThirdPartyMeasurement / CalibratedPhoto / UserInput / Inferred / Synthetic。
- `sourceReference`：URL、手册名、页面、照片或测量记录。
- `method`：测量或推算方法。
- `observedAt`：采集日期。
- `uncertainty`：可选的误差值或范围，带单位。
- `verificationStatus`：未验证、已交叉检查、独立测量验证等。
- `notes`：遮挡、透视、零件位置、尺码或组件版本等限制。

厂商公布的 Reach/Stack 与照片测得的主转点，不能共用一个笼统的“官方车型数据”标签。

### 4.7 文件和数据库版本

需分别维护：
- Bike JSON 文件 schema version。
- IndexedDB 数据库版本。
- 云端数据库迁移版本。
- Kinematics / Dynamics solver version。
- Metric definition version。

JSON 导出应保留单位、坐标系、来源、不确定度、版本和必要的迁移信息。旧的 `ProjectDocument v1` 应保留为可导入的 StandaloneStudy，而不是粗暴改成 BikeProfile。

## 5. 个人车库和账号存储研究

### 5.1 产品要求拆分

- 私有个人车库：默认只有所有者可读取/编辑/删除。
- 本地缓存与离线工作：短期网络中断不应导致用户丢失正在编辑的模型。
- 云端账户保存：登录后能跨设备恢复自己的车型资料。
- 导入/导出：无论云端或本地都允许完整导出。
- 未来分享：Public / Unlisted / Specific User / Team 等权限应与 Private 分开设计。
- 社区发布：发布应产生明确的分享/发布版本；不能把私有草稿自动暴露。

### 5.2 后端候选

| 候选 | 适合之处 | 需要审查的问题 |
|---|---|---|
| Supabase | PostgreSQL 关系模型、Auth/JWT、Row Level Security、JSONB、文件存储；适合 Bike → Size → Configuration → Analysis 关系 | RLS、表级 grants、备份、地区、文件配额和成本必须审查；任何 service role secret 不得放进浏览器 |
| Appwrite | Auth、数据库、Storage、细粒度权限；支持关系型 TablesDB 和文档型 DocumentsDB，也可自托管 | 数据库模式、云端区域、维护/迁移成本、权限配置和产品成熟度需实测 |
| Firebase | Auth 与 Firestore Security Rules 集成较成熟，客户端离线能力和文档模型适合快速用户数据应用 | 多层车型关系、版本历史、复杂筛选和跨实体一致性需要仔细设计；Firestore 文档/查询边界需验证 |

**暂定评估顺序：优先把 Supabase 作为候选方案深入验证，Appwrite 作为对照；暂不锁定后端。**

原因是自行车档案会有多尺码、多配置、组件、分析、版本、来源和以后社区权限等关系；PostgreSQL 的关系约束与 JSONB 灵活字段组合看起来适合。不过后端选型必须做最小安全验证和迁移测试后才可定案。

任何公开数据库 API 都必须具备服务端强制的用户级访问控制。以 Supabase 为例，官方文档要求对暴露给客户端的表正确配置 grants 和 RLS；不能仅靠前端隐藏按钮来保护私人数据。

### 5.3 推荐的保存策略

短期保留 local-first：本地 IndexedDB 是离线工作副本；云端 account library 作为同步/备份目标；JSON 是用户可携带的完整备份。

数据层应使用 repository interface，避免 UI 与 Supabase/Appwrite/Firebase 的具体 SDK 耦合。先建立 schema 和 repository contract，再决定云端适配器。

## 6. 二维悬架演示与动态模拟研究

### 6.1 两种模式必须有不同名称和计算契约

**Mode A — Kinematic Playback（运动学演示）**
- 根据预设行程或车轮路径驱动悬架机构。
- 显示连杆姿态、前后轮位置、shock/fork displacement 和曲线。
- 可播放、暂停、逐帧、慢速、选择不同障碍路径。
- 如果车轮路径是预先指定的，弹簧/阻尼调节不会改变运动结果；界面必须如实说明。

**Mode B — Dynamic Ride Simulation（动态响应模拟）**
- 地形剖面和速度作为外部输入。
- 弹簧力、阻尼力、轮胎接触、整车质量和前后悬架耦合共同决定随时间变化的运动。
- 改变弹簧/阻尼或质量输入后，重新积分系统运动，动画和曲线才会发生有物理依据的变化。
- 所有简化假设、测量缺口、模型等级和数值限制必须显示。

### 6.2 公开研究显示的建模层级

| 研究 | 主要方法/发现 | 对项目的意义 |
|---|---|---|
| Development of a Freeride Mountain Bike Suspension Fork (first published online 2008-09-18, Journal of Sports Engineering and Technology) | 建立非线性双气室/液压前叉模型，并接入 sprung/unsprung mass、轮胎柔顺性和变化地形输入 | 高精度 component dynamics 很复杂；空气弹簧内部结构和液压细节不能仅凭 PSI 猜出 |
| Identification and Modeling of a Mountain Bike Front Suspension Subsystem (2023, Bicycle and Motorcycle Dynamics Symposium) | 从 quarter-car / Kelvin–Voigt 前叉+轮胎模型起步，并用 impact sled 数据比较模型响应；结果说明关键参数和模型复杂度会影响拟合 | 适合作为先做前叉子系统、逐步增加参数并对照实测的路线 |
| Radial Stiffness and Damping of Mountain Bike Tires Subject to Impact (published online 2024-09-02; journal volume 63, issue 10, 2025) | 实测多种 MTB 轮胎的冲击径向刚度/阻尼，用 Kelvin–Voigt 近似；讨论 impact 与 in-contact 两个响应区间 | 轮胎不是刚性圆轮；动态模拟应把轮胎柔顺性当成独立参数和不确定来源 |
| Mountain Bike Suspension Mechanism Dynamic Simulation (2022, Journal of Physics: Conference Series) | 用 SOLIDWORKS Motion 建立悬架与转动凸轮/障碍接触模型，对比不同 bump 尺寸与速度下的簧上/簧下响应 | 证明障碍轮廓、通过速度和动态响应曲线可成为演示工作流；论文规模有限，结果不应当作通用真实性证明 |
| A Dynamic System Model of an Off-Road Cyclist (1997, Journal of Biomechanical Engineering) | 通过实验识别车手手臂、腿部与躯干相关动态特性；研究指出车手可用集总弹簧/阻尼模型近似，但需要实验拟合 | 将车手仅当一个刚性质量是早期简化，不代表完整的骑手—车辆动态行为 |

### 6.3 推荐的动态模拟起点（待数值验证）

候选是一个二维、前后轮联动的 reduced-order（降阶）模型，而不是直接上全套 3D multibody：

- 簧上主体：车架 + 车手的等效质量、质心位置和俯仰惯量。
- 前簧下组件：前轮及可合理集总的前叉下部质量。
- 后簧下组件：后轮及可合理集总的后部运动组件质量。
- 前悬架坐标：前叉行程。
- 后悬架坐标：由真实机构 solver 提供的独立广义坐标；后轴轨迹、避震器行程和它们的导数由同一 kinematics model 计算。
- 轮胎：第一版可从简化径向弹簧/阻尼与单边接触开始，之后按数据加入非线性和冲击/接触两种参数区间。
- 地形：可重复的障碍剖面函数 (h(x))，加车辆前进速度；前后轮按轴距依次遇到同一地形。
- 弹簧：线性 coil 或用户导入的实测 force–displacement 曲线；空气弹簧可使用有来源的测量曲线或明确标记的近似模型。
- 阻尼：实测 force–velocity 曲线优先；没有数据时只能使用清楚标注的简化模型，不得把某个调节旋钮的 click 数直接当成真实阻尼系数。
- 数值方法：待原型验证积分器、时间步长、接触切换稳定性和能量误差后确定。

一种适合作为研究基线的状态变量组合是：簧上主体的垂向位移与俯仰角，加前、后悬架广义行程及其速度。实际方程应从拉格朗日/虚功或完整约束动力学推导，结合 kinematics 的 Jacobian 将 shock/fork force 映射到车轮和车架，而不是把前后悬架当作两个互不相关的 GIF。

**初期不要声称模拟器能预测真实骑行表现。** 在只有估计质量、简化轮胎和假设的阻尼曲线时，应把结果标成“研究/教学用简化模型”，并提供参数敏感性与模型限制。

### 6.4 用户调节参数的真实性要求

- PSI 不是独立的空气弹簧力曲线。气室体积、正负气室、负弹簧和有效面积都会影响力—行程关系。
- HSC/LSC/HSR/LSR clicks 不是直接的阻尼力系数；没有阀系数据或实测 force–velocity 数据时不能准确还原 damper force。
- 若只做 Kinematic Playback，弹簧/阻尼变化不能改变指定的车轮位移路径。
- 若要让参数真实改变过障碍响应，必须使用动态方程求解，并让前后轮通过速度、轮胎接触和车架姿态参与计算。

## 7. 真实车型数据与照片标定

### 7.1 资料等级

建议按以下顺序组织资料：

1. 厂商官方 CAD / 尺寸工程图 / 服务手册 / 技术文件。
2. 厂商官方几何表、组件规格和可验证的调节配置。
3. 独立实物量测并保留仪器、方法和误差。
4. 有尺度基准与校准流程的侧视照片测量。
5. 第三方分析软件中的用户模型或论坛资料。
6. 未验证的推算或合成数据。

公开车型数据库中的用户模型只能作为寻找线索和建立候选模型的来源，不得自动升级为官方/验证几何。

### 7.2 图片标定流程候选

同类工具文档支持在侧视图片上对齐 BB/轮轴，输入已知长度进行缩放和旋转，再手动修正点位。推荐流程：

1. 尽量获取与车架平面垂直的非驱动侧/驱动侧正侧图。
2. 选择同一平面内的已知长度作尺度基准（例如已确认的轮胎外径、后中心长度或避震器眼到眼长度）。
3. 对齐 BB、前后轮轴及已知方向，处理镜像方向。
4. 逐个标注 pivot、shock eye、后轴和关键几何点。
5. 用第二个独立已知长度交叉检查尺度和畸变。
6. 对遮挡点、透视、镜头畸变和轮胎尺寸不确定性记录误差。
7. 将其标记为 CalibratedPhoto / Estimated，除非后续实物测量或 CAD 交叉验证，不得标成 OEM-verified。

单一尺度参考只能校准平面内尺度，不能自动消除明显透视变形或相机斜拍导致的投影误差。

### 7.3 首批真实数据集建议

先选择结构和资料条件有代表性的 5–8 个车型，不以数量为目标：
- 用户自己的 COMMENCAL Meta SX V5：用作用户录入与测量流程的案例；已知厂商公开的基本几何/组件信息不代表内部 pivot 坐标已知。
- COMMENCAL Supreme DH V5.2：用于多配置/冲击用途场景；四种 shock-anchor 调节信息要与几何 flip-chip 分开表达。
- 典型 single-pivot 与四连杆车型各若干，用公开图纸、手册或可验证实测作为样本。
- 至少一个多尺码车型，用于验证 FrameSize / Configuration 数据模型。

## 8. 下一轮研究与工程决策

### 研究任务顺序

1. **数据模型规格**：完整字段字典、实体关系、坐标合同、JSON 示例、来源/误差元数据和版本迁移规则。
2. **求解器拓扑升级设计**：将现有专用 SinglePivot / FourBar 输入映射到统一机构域模型，同时列出 rear axle attachment 和 fork model 目前不支持的情况。
3. **Personal Garage 原型规格**：创建向导、模板类型、自由编辑、列表/搜索、版本、导入/导出和私有账号/本地缓存状态。
4. **后端选型实验**：Supabase 与 Appwrite 做最小 proof-of-concept，验证用户数据隔离、JSON 大对象、并发更新、备份/恢复和导出；Firebase 作为备选对照。
5. **动态模型数学规格**：明确状态变量、自由度、质量集总、弹簧/阻尼曲线输入、轮胎接触、地形和速度；先验证前叉子系统，再扩展前后整车。
6. **车型数据库样本**：建一个有来源等级与误差的样本集，验证图片标定流程。
7. **跨端 UI 与术语**：页面流程、断点、触屏操作和简体中文术语表。

### 进入代码实现前的验收条件

- Bike Profile 与 Standalone Analysis 的数据契约明确，不互相覆盖。
- 单位和坐标系没有歧义，样本数据可往返导入/导出。
- 旧 `ProjectDocument v1` 可被导入/迁移，原始信息不会静默丢失。
- 一个车型有多尺码、多配置，并且能够明确区分输入值、派生值和未经验证的推算值。
- 只有 solver 实际支持的拓扑才允许进入可计算状态。
- 动态模拟至少有一个可重复的地形输入、一个解析/参考测试案例和数值稳定性报告。
- 账号数据的访问边界由服务端验证，前端隐藏按钮不算权限控制。
- 所有新功能都经过 desktop + mobile QA，并披露没有实测的设备/浏览器。

## 9. 参考来源

### 产品与工具

- Linkage X3 官方主页与功能介绍：https://www.bikechecker.com/
- Linkage X3 介绍：https://www.bikechecker.com/intro.php
- Linkage X3 详情：https://www.bikechecker.com/details.php
- Linkage X3 FAQ（照片建模与模板）：https://www.bikechecker.com/faq.php
- Linkage X3 手册入口：https://www.bikechecker.com/linkagedoc/intro.htm
- syn Linkage Designer：https://syn.bike/
- syn 创建机构文档：https://syn.bike/docs/creating-linkages
- syn 加载/保存文档：https://syn.bike/docs/loading-and-saving-bikes
- syn 坐标与运动学定义：https://syn.bike/docs/definitions
- syn 弹簧模型文档：https://syn.bike/docs/springs
- Kinema：https://www.kinema.bike/
- Kinema Getting Started：https://www.kinema.bike/docs/getting-started
- Kinema Files & Library：https://www.kinema.bike/docs/files-library
- BikeCAD：https://bikecad.org/
- BikeCAD 用户指南：https://bikecad.org/user_guide

### 动态建模研究

- Khabibullin et al. (2022), *Mountain bike suspension mechanism dynamic simulation*, Journal of Physics: Conference Series 2373, 092004. DOI: https://doi.org/10.1088/1742-6596/2373/9/092004
- Schoeneck, Sadauckas & Nagurka (2023), *Identification and Modeling of a Mountain Bike Front Suspension Subsystem Equipped with a Telescopic Fork and Tire Damping*, Bicycle and Motorcycle Dynamics Symposium. DOI: https://doi.org/10.59490/65037d87d2719ed4543447a7
- *Radial stiffness and damping of mountain bike tires subject to impact determined using the coefficient of restitution* (2024). DOI: https://doi.org/10.1080/00423114.2024.2398001
- *Development of a freeride mountain bike suspension fork* (2008). DOI: https://doi.org/10.1002/jst.16
- Wang & Hull (1997), *A dynamic system model of an off-road cyclist*. DOI: https://doi.org/10.1115/1.2796088
- Liu et al. (2013), *Simulation of Riding a Full Suspension Bicycle for Analyzing Comfort and Pedaling Force*. DOI: https://doi.org/10.1016/j.proeng.2013.07.061

### 账号与权限

- Supabase React quickstart：https://supabase.com/docs/guides/getting-started/quickstarts/reactjs
- Supabase Auth architecture：https://supabase.com/docs/guides/auth/architecture
- Supabase Row Level Security：https://supabase.com/docs/guides/database/postgres/row-level-security
- Appwrite Auth accounts：https://appwrite.io/docs/products/auth/accounts
- Appwrite permissions：https://appwrite.io/docs/advanced/security/permissions
- Firebase Security Rules with Auth：https://firebase.google.com/docs/rules/rules-and-auth

---

**报告结论：** 研究支持先把 Bike Profile / Configuration / Suspension Topology / Component / Analysis Run / Provenance 建立为明确的独立领域对象；动态演示则按运动学播放与力学响应两种模式分阶段设计。现有 0.7.0 代码可以作为专用求解器基础，但不应直接扩张为完整车型数据结构或全车动态模型。


## 10. 第二轮核验与架构细化（2026-12-22）

### 10.1 竞品能力边界：动画、准静态力学与时域动态不可混称

进一步核对官方产品页和文档后，需要把几个能力层级分开：

| 层级 | 输入与计算 | 可以回答的问题 | 不应声称的能力 |
|---|---|---|---|
| 运动学 | 机构几何、输入行程/姿态 | 车轴、连杆、避震器如何移动 | 弹簧或阻尼对冲击响应的真实影响 |
| 准静态弹簧/轮端分析 | 杠杆曲线 + 弹簧力—行程曲线 | 某一行程位置的弹簧支撑力、轮端力、轮端刚度 | 动态过障碍时的峰值/时域响应 |
| 多体运动学动画 | 机构求解结果随输入变化的动画 | 让用户观察机构动作 | 未经动态方程求解的惯性、阻尼和轮胎冲击响应 |
| 时域动力学 | 质量/惯量、弹簧、阻尼、轮胎接触、道路输入、速度及耦合求解 | 车辆随时间通过地形的动态响应 | 在缺少实测参数和验证时，不能声称等于真实骑行表现 |

Linkage X3 官方详情列出 2D 悬架分析、结果动画、弹簧特性编辑、模板/照片建模、机构力计算和公开模型库；但功能列表本身不足以证明其动画使用整车/车手/轮胎的时间域动力学积分。对我们的竞品记录应标为“明确有机构分析与动画；完整冲击动态求解范围待核实”，不推断未公开的内部实现。

syn 的文档区分运动学曲线、实测弹簧 force–displacement、线性 coil、轮端力和轮端刚度。它还会根据固定 rate 或 shock sag 等输入计算静态支撑关系。这些能力适合做后续 Suspension Lab 的准静态基础，但不是完整的地形冲击模拟。

Kinema 官网公开列出前后悬架同视图、前叉独立建模、照片标定与全行程运动学；公开说明中没有足够证据确认完整前后轮动态冲击求解器。应归为“全车前后端运动学分析参照”，而非已确认的时域动态模拟竞品。

### 10.2 个人车库的数据对象进一步收敛

不建议在第一版引入过多层级。推荐按以下最小可扩展领域模型启动：

1. **BikeProfile**：用户可独立创建和拥有的完整自行车档案。品牌、型号、年份等身份字段可以为空，因此自定义车架也能建立档案。
2. **FrameSize**：该车架平台的尺码几何。所有几何字段带单位、参考系及来源；可以定义一个或多个尺码。
3. **BikeConfiguration**：某个可分析的具体配置，如轮径/mullet、前叉 A2C/行程、几何 flip-chip、悬架 anchor/flip-chip 位置、轮胎外径等。离散设置应使用有名称的枚举/档位，而非一个含糊的 boolean。
4. **ComponentInstance**：这辆车上实际安装的 fork、shock、wheel/tyre 等组件。组件目录数据与某用户安装的实例分开。
5. **SuspensionModel**：具体的刚体/关节拓扑、点位附件、参考位姿、自由度和求解器兼容标记。
6. **GeometryObservation**：一个已输入或测量的几何字段/点位及其 provenance、测量方法、时间和不确定度。
7. **AnalysisRun**：某次计算的不可变快照，包含 BikeProfile、尺寸、配置、组件、模型、solver 和 metric version；允许没有 BikeProfile 的独立研究模型。

第一版不要求用户知道这些内部对象。简单向导把它们组合在一个“我的自行车”里；高级视图才显示结构树和精确坐标。

用户个人档案是用户拥有的记录；未来经核验的公共车型资料应另设来源/版本记录，再由用户选择“复制到我的车库”。不要让公共目录的更新自动覆盖用户修改过的私人几何。

### 10.3 尺码和配置不能被简单合并

syn 的公开文档示例中，连杆铰点可以跨尺码共享，而中轴和前后轮点位随尺码几何变化；这是一种可用的工作流，不是所有车架都适用。

我们的模型应支持两类情况：
- **Shared linkage geometry**：多尺码共用同一套机构点位，但 BB、轮轴或其它坐标跟随尺码几何改变。
- **Size-specific linkage geometry**：每个尺码拥有独立点位或覆盖数据。

同样，Supreme DH V5.2 一类车架的四档 shock-anchor 位置与独立几何 flip-chip，必须作为不同的 configuration parameter 保存。若一次配置改变了 pivot/anchor 的实际位置，分析快照要保存最终坐标和配置来源，不能只保存一个 UI 标签。

### 10.4 几何模板与创建向导的推荐流程

综合 Linkage X3、syn、Kinema 与 BikeCAD，建议创建流程不是一页超长表格，而是一个可随时返回的向导：

- Step A — 身份：品牌/型号/年份/车架尺码（都允许未知或自定义）。
- Step B — 车架几何：用户可选择关键尺寸填写、完整尺寸表或“先跳过”。
- Step C — 悬架类型：只显示当前求解器支持的模板，并标出“可编辑但尚不支持计算”的研究模板。
- Step D — 几何来源：手工坐标、照片底图标定、模板起点、导入文件。
- Step E — 组件与配置：前叉、后避震器、车轮/轮胎及 flip-chip/anchor 状态。
- Step F — 验证：显示缺失值、闭环/自由度/可达性诊断、来源覆盖和可信度状态，再保存到私人车库。

创建后进入工作区，图形节点编辑和数字输入应始终相互同步。模板只给一个结构起点，不得暗示它已匹配真实车型。

### 10.5 照片标定的准确性边界

Linkage X3 FAQ 明确建议尽可能使用正侧面、相机平面垂直于车架侧面并避免透视/桶形畸变的图像；BikeCAD 与 syn 也提供照片作为背景和尺度标定工作流。syn 文档还说明来源照片可能需要按非驱动侧镜像处理。

因此我们的 Photo Trace 只应是“辅助标注/测量流程”：
- 校正车身朝向与左右镜像；
- 使用已知长度建立尺度（优先同平面、已知规格的轮胎外径或其它可靠尺寸）；
- 用第二个独立已知尺寸检验尺度和透视误差；
- 标注坐标时允许范围/误差，遮挡点不强行精确化；
- 保留原图、标定参数和点位标注版本；
- 对透视明显、相机斜拍、车架不在同一平面或轮胎外径未确认的图像降低可信度。

单一参考长度只能确定像素尺度，不能消除透视；普通单张侧照也不能证明后悬架所有 pivot 的真实三维位置。

### 10.6 账号与后端：技术倾向及必须验证的控制

目前最值得先做概念验证的是 Supabase（Postgres + Auth + RLS），Appwrite 为第二候选。Firebase 保留比较，不先锁定。

原因：
- BikeProfile / FrameSize / Configuration / Component / AnalysisRun 有清楚的实体关系，Postgres 外键和事务适合保证一致性；
- 变化较大的 linkage topology、point arrays 和来源元数据可以放在经过版本化的 JSONB 字段，避免整个数据库退化为一个无法查询的大 JSON 文档；
- RLS 可以将每条用户拥有的数据限制为 auth.uid() = owner_id，并对 SELECT / INSERT / UPDATE / DELETE 分别定义与测试策略；
- Appwrite 提供表级与行级权限，但必须理解启用 Row Security 的条件，以及表级权限会覆盖其所有行的访问；
- Firestore 的文档权限与 rules 也可做到用户隔离，但车型、尺寸、组件、配置、分析历史之间的关系和跨实体事务需要额外设计。

选型 POC 必须通过以下安全/数据验收：
1. User A 无法读取、枚举、更新或删除 User B 的 BikeProfile、组件、配置或分析记录；
2. 故意篡改 owner_id / parent_id 的写入被服务器拒绝；
3. 匿名用户没有任何私人记录读取权限；
4. 导出只返回当前用户可访问的完整档案；
5. 删除/归档行为和历史分析保留策略明确；
6. 并发保存有版本冲突处理；
7. 云端断线时本地工作可继续，恢复后能检测同步冲突；
8. 浏览器内绝不存放可绕过 RLS/权限体系的 service-role / server API key。

本地 IndexedDB 可以继续作为第一阶段工作副本，但要加上用户/工作区隔离和文件 schema migration；在真正实现登录与云端前，不称为“账号存储”。

### 10.7 动态模拟候选模型：先建立最低可用物理边界

第一版 Dynamic Ride Simulation 候选是一个**二维前后轮耦合、简化整车模型**，而不是对现有后悬架扫角动画附加几条弹簧曲线。

候选广义坐标可以从四个自由度开始：
- 车架/车手簧上质量的垂向位移 z；
- 车架/车手俯仰角 theta；
- 前轮/前叉下部的前端悬架相对行程 q_f；
- 后轮/后部运动组件的后端悬架广义坐标 q_r。

地形以沿行驶方向定义的轮廓函数 h(x) 表示；前后轮在给定前进速度 v 下依次遇到同一地形。前轮轴由车架姿态、转向轴方向和前叉行程决定；后轮轴由车架姿态和真实后悬架运动学 A(q_r) 决定。轮胎接触力由轮胎压缩、速度和非穿透条件计算。

系统形式可写为：

M(q) qdd + C(q, qd) + G(q) = Q_spring + Q_damper + Q_tire + Q_external

质量矩阵不能只用车手总重量直接代替。至少需要簧上质量、前后簧下等效质量、车架/车手俯仰惯量和关键质量位置。若暂时忽略运动连杆质量或人体主动调节，必须明确标为简化假设。

四自由度只是可研究的候选，不是已经证明足够的最终模型。前后轮 tire contact、杆件质量/惯量、非线性前叉力曲线、接触切换和阻尼模型会影响实际自由度和数值稳定性。应先做单前叉 quarter-car 验证，再扩展到前后轮耦合模型，最后才加骑手主动控制或更完整多体结构。

参数输入建议：
- Fork / shock spring：优先载入实测 force–displacement 曲线；无曲线时使用明确命名的线性/简化空气弹簧近似。
- Damping：优先使用对应速度、方向、温度和调节配置的实测 force–velocity 曲线；只有 click 数而没有力学数据时，不能转换成真实阻尼系数。
- Tyre：使用实测或明确假设的径向刚度/阻尼；初步 Kelvin–Voigt 只是一阶近似，轮胎接触为单边约束，不能承受拉力。
- Terrain：先用可重复的圆弧凸包、阶跃/台阶和连续波形；需明确障碍高度、长度和前进速度。

### 10.8 动态模拟文献日期和证据强度修正

需更正第一版报告中的参考文献年份：
- *Development of a freeride mountain bike suspension fork* 的正式首次在线发表日期为 **2008-09-18**，不是 2007。论文模型将双气室空气弹簧、阀门流量/油液、弹簧与机械止挡、簧上/簧下质量、轮胎柔顺性及变化地形输入组合为耦合非线性微分方程，并以实验测试资源进行验证讨论。这说明高保真叉模型的工作量非常大，不应成为第一版模拟器的起步目标。
- *Radial stiffness and damping of mountain bike tires subject to impact...* 于 **2024-09-02** 在线发表，正式期刊卷期为 *Vehicle System Dynamics* 63 卷（2025 年，第 10 期）。引用时应同时注明 online-first 与卷期年份，避免把期刊卷期误当成首次发表年份。
- 2023 前叉子系统论文使用 quarter-car + fork/tire Kelvin–Voigt 层级，并将复杂度不同的响应与 impact sled 测试对比；这更适合作为我们的第一阶段动态原型验证参照。
- 2022 IOP Conference Series 论文使用 SOLIDWORKS Motion、旋转凸轮式障碍和轮胎接触，描述特定试验装置下的簧上/簧下响应。这是有用的仿真工作流参考，但不能单独证明它对真实山地骑行具有普适预测精度。
- 1997 off-road cyclist 动态模型通过对七名经验骑手做振动测试，识别手臂、腿部和躯干相关响应，用集中参数弹簧/阻尼模型拟合人体动力学。把 rider 仅作为一个刚性质量将是明确的模型简化。

### 10.9 第一阶段实施重点重新排序

用户明确要求个人车型先保存在自己的账号中，而非只存在当前设备。因此云端私有账号车库应纳入 0.8.0 的交付目标；IndexedDB 只能作为离线缓存/本地工作副本，不能作为账号存储的替代品。

结合上述证据，推荐把下一轮工程优先级进一步收敛成：

1. 保持并稳定当前 solver；完成 branch continuity / near-toggle 和现有交互的可靠性收尾。
2. 先定 BikeProfile / FrameSize / BikeConfiguration / SuspensionModel / Component / GeometryObservation / AnalysisRun 的最小 schema，提供可读 JSON fixture。
3. 保留旧 ProjectDocument v1 作为 StandaloneStudy 迁移来源，不破坏已有保存数据。
4. 立即做 Supabase 与 Appwrite 的最小后端 POC，验证认证、用户隔离、权限规则、数据关系、并发保存、备份与完整导出，再确定云端服务。
5. 在 0.8.0 实现私有账号车库：用户登录后管理自己的车辆；IndexedDB 提供离线工作和缓存；JSON import/export 始终可用。未完成服务端隔离测试前，不开放真实用户数据。
6. 构建少量经过来源分级的数据样本，以真实流程检验 schema 和 photo tracing，不以车型数量为目标。
7. 做 Kinematic Playback 交互原型：调用同一个 solver 输出驱动动画，先不引入弹簧/阻尼动态响应。
8. 独立建立前叉 quarter-car 动力学原型和参数识别/参考测试，再决定 full-bike dynamic model 是否可行。

### 新增官方参考链接

- Linkage X3 官方功能边界：https://www.bikechecker.com/details.php
- Linkage X3 官方照片建模 FAQ：https://www.bikechecker.com/faq.php
- syn Geometry / linkage / frame-size workflow：https://syn.bike/docs/creating-linkages
- syn private/public/team database and file import/export：https://syn.bike/docs/loading-and-saving-bikes
- syn kinematic coordinates and ground/bike reference：https://syn.bike/docs/definitions
- syn measured spring curves and spring setup：https://syn.bike/docs/springs
- Kinema front/rear kinematics and photo tracing：https://www.kinema.bike/
- BikeCAD geometry editing / photo reference / dimensions：https://www.bikecad.ca/intro_to_website
- BikeCAD photo underlay workflow：https://www.bikecad.ca/import_photo
- BikeCAD Pro user-defined dimensions and output：https://www.bikecad.ca/bikecadpro
- Supabase JSON/JSONB data guide：https://supabase.com/docs/guides/database/json
- Supabase RLS and user-owned rows：https://supabase.com/docs/guides/database/postgres/row-level-security
- Appwrite table and row permissions：https://appwrite.io/docs/products/databases/tablesdb/permissions
- Firebase Firestore auth conditions：https://firebase.google.com/docs/firestore/security/rules-conditions



### 10.10 真实车型公开数据可获得性：初步样本

这轮检索进一步证明：厂商通常会公开车架几何、行程、避震器规格、配置档位和零件爆炸图，但不一定公开可直接还原机构的尺寸化 pivot 坐标。应将“厂商确认的车辆规格”和“可求解的悬架坐标模型”作为两种不同的数据成熟度。

| 样本 | 官方公开资料能确认的内容 | 尚未确认的内容 | 建议用途 |
|---|---|---|---|
| COMMENCAL Meta SX V5 | 165 mm 后行程、230×65 mm 避震器、轮径/多尺码几何表、上下连杆及零件编号 | 没有公开完整尺寸化铰点坐标图 | 用户个人档案首个真实资料案例；不能直接当作可求解 OEM linkage |
| COMMENCAL Supreme DH V5.2 | 220 mm 后行程、250×75 mm shock、五种尺码和 Low/High 几何、四档 shock-anchor 位置、独立几何 flip-chip | 公开页面未提供所有 pivot/anchor 的精确尺寸化坐标 | 测试多配置数据模型，重点验证四档 shock-anchor 与几何 flip-chip 不被合并 |
| Dartmoor Rocbird Trail 2024 | 官方发布 suspension curves PDF，公开 anti-rise、anti-squat 与 leverage ratio 曲线 | PDF 曲线并不等于完整 pivot 坐标或 CAD | 可作为官方曲线数字化的对照样本；数字化曲线须记录像素读取误差 |
| Jamis Hardline / 3VO（2019 产品目录） | 厂商产品目录中公开 3VO suspension leverage curve | 目录曲线不提供全部机构点位及精确模型文件 | 测试“只有厂家曲线、没有铰点”时的参考数据存储方式 |

第三方 PMB Suspension 页面列出多种自行车的平均杠杆比、进程百分比、SAG 和 SAG 处杠杆比，包括 Commencal Supreme DH V5、Santa Cruz V10、Specialized Demo 等。该网页未给出每个数字的点位模型、尺码、计算假设或独立验证方法。因此它可以成为交叉核验的低置信度参考，但不能作为 OEM 几何模型或金标准。

**当前结论：** 真实车型库不能只追求录入车辆数量。每个条目应清楚展示“已确认规格”“已知曲线”“机构点位未知”“已重建但未验证”等状态。即便 Reach/Stack 和后行程来自官方页面，也不意味着 pivot 坐标已知。

### 10.11 首批车型与样本策略

建议首批只建立少量、证据互补的样本：

1. **Meta SX V5 用户车型档案**：用来验证用户填写官方尺寸、组件实例、个人车架信息和“内部 pivot 坐标待补”的场景。
2. **Supreme DH V5.2 平台记录**：用来验证 multi-size、Low/High 几何 flip-chip、四档 shock-anchor 和后续组件配置的分层。
3. **Dartmoor Rocbird Trail 2024 曲线参考**：用来验证官方公开 leverage/anti 曲线的数字化、来源和误差存储。
4. **Jamis 3VO 曲线参考**：用来验证非单调/多阶段 leverage curve 的显示和来源标注。
5. **一个单转点合成基准模型 + 一个四连杆解析基准模型**：用于 solver 数学测试，清楚标为 synthetic，不伪装真实车型。

对 COMMENCAL 两个车型，如果以后有可测实车或高质量侧视照片，可以把点位模型追加到原始 BikeProfile 的一个明确版本中；不得静默覆盖先前只包含官方规格的档案。

### 10.12 本轮补充官方/公开来源

- COMMENCAL Meta SX V5 官方技术页（尺码几何、后行程、shock 规格及上下连杆零件信息）：https://www.commencal.com/en/tech-meta-sx-v5.html
- COMMENCAL Supreme DH V5.2 官方技术页（后行程、shock 尺寸、四档 shock-anchor、几何配置）：https://www.commencal.com/us/en/tech-supreme-dh-v5-2.html
- COMMENCAL Supreme DH V5.2 官方几何与 flip-chip 信息：https://www.commencal.com/us/en/landing-supreme-dh-v52.html
- Dartmoor 2024 Rocbird Trail 官方悬架曲线 PDF：https://dartmoor-bikes.com/sites/default/files/2023-11/2024_Dartmoor_Rocbird-Trail_suspension-curves.pdf
- Jamis 2019 产品目录（含 3VO / Hardline leverage information）：https://www.jamisbikes.com/wp-content/uploads/2022/02/19_JAMIS_CATALOG.pdf
- PMB Suspension 第三方杠杆比/Progression 汇总（只作低置信度交叉核验）：https://www.pmbswiss.ch/pages/leverage-ratios-progression


### 10.13 BikeProfile JSON 契约草案（研究用）

下面是用于确定领域边界的结构草案，不是已经提交到应用代码的正式 schema。所有示例中的数值均为占位，不代表任何真实车型。

```json
{
  "documentType": "mtb-suspension-lab.bike-profile",
  "schemaVersion": 1,
  "profileId": "user-owned-id",
  "revision": 1,
  "identity": {
    "displayName": "My DH Bike",
    "brand": null,
    "model": null,
    "modelYear": null,
    "category": "downhill"
  },
  "frameSizes": [
    {
      "id": "size-l",
      "label": "L",
      "coordinateSystem": {
        "dimension": 2,
        "plane": "side-view",
        "unit": "mm",
        "origin": "bottom-bracket",
        "xPositive": "front",
        "yPositive": "up",
        "referencePose": "suspension-top-out"
      },
      "measurements": [],
      "suspensionModelId": "rear-linkage-v1"
    }
  ],
  "components": [],
  "configurations": [],
  "suspensionModels": [
    {
      "id": "rear-linkage-v1",
      "topology": {
        "bodies": [],
        "joints": [],
        "attachments": []
      },
      "inputCoordinate": null,
      "assemblyBranch": null,
      "solverCompatibility": {
        "solverId": null,
        "status": "not-yet-supported"
      }
    }
  ],
  "sources": [],
  "createdAt": "ISO-8601",
  "updatedAt": "ISO-8601"
}
```

约定：
- 缺失的真实数据保持 null/空集合，并显示“未填写/未知”，不生成默认的假坐标。
- 车型几何尺寸是参数值；悬架点位是坐标值；两者使用不同字段模型。
- FrameSize 可以绑定一个机构模型，也可通过显式覆盖数据指向尺码专属模型。
- BikeConfiguration 负责选择某个尺码、车轮/轮胎、前叉、后避震器以及芯片档位；它不复制整份主档。
- 每个关键尺寸和每个机构点位必须带独立来源/验证状态；不能只在整辆车上挂一个“verified”。
- AnalysisRun 导出独立存档，包含当次完整模型快照，不依赖未来某个可变的 BikeProfile 才能重现。
- 数据文件格式应公开、有版本号、可校验、可迁移；云端数据库内部组织可以不同，但导入导出必须保持上述领域语义。

### 10.14 机构拓扑的统一表达草案

建议在数据层表达刚体和关节，而在求解层按已验证机构选择专用求解器：

- Ground / Frame 是固定刚体。
- MovingBody 是相对车架运动的刚体；每个刚体拥有局部坐标系。
- Revolute Joint 由两个刚体上重合的局部点定义。
- Prismatic Joint 描述沿指定轴的相对平移，未来再启用。
- Attachment 是有语义的局部点，例如 rear axle、shock eye、fork axle、brake caliper。
- Input Coordinate 定义机构被驱动的自由度、起始姿态、范围和正方向。
- Assembly Branch 记录初始装配分支及连续性不变量。
- Solver Compatibility 指明当前实现是否能解该拓扑，不能只依据 marketing topology 名称。

当前 SinglePivot 和 FourBar 是专用 solver adapters。统一 schema 应能映射这两种已验证模型，但不能让任意刚体/关节图自动继承这两种求解器的正确性。新拓扑必须有独立 mobility、闭环、分支、导数和奇异性验收。



### 10.15 UI 与双端交互的初步设计原则

对标工具的主要布局都围绕“机构画布 + 模型参数 + 图表/结果”组织；BikeCAD 侧重参数化车架和可见尺寸标注，syn 将几何表、机构、运动学点和 shock 分区，Kinema 强调整车前后悬架与多曲线同屏。它们提供了成熟桌面工程工作流的参考，但不意味着我们应把窄屏手机压缩成三栏。

**桌面建议：**
- 左侧：Bike / Frame Size / Configuration / Suspension Model 的树状导航。
- 中央：可缩放、可平移的侧视 2D 画布；负责照片底图、几何标注、拖动编辑和动画。
- 右侧：当前所选项目的属性检查器；数值输入、来源、误差和求解器支持状态。
- 底部或可收起 Dock：曲线、分析数据、时间轴和播放控制。
- 面板可折叠/调整宽度，用户可以选择 Explore（基础）、Analyze（数据）、Engineering（完整参数）深度。

**移动端建议：**
- 使用单主画布；模型树、属性和曲线通过底部导航/抽屉切换，不在 390px 左右的屏幕上保留压缩侧栏。
- 当前选中节点的常用编辑参数放在 Bottom Sheet；高级点位坐标和来源细节放在二级面板。
- 演示模式始终将播放/暂停、重置、速度和当前前后行程放在可触达区域。
- 手势必须区分：画布平移、缩放、节点拖动、页面滚动；使用 pointer events/pointer capture 统一鼠标与触屏输入，避免把拖拽事件和原生滚动冲突。
- 提供数值输入作为拖动之外的精确方式；误触后有撤销/恢复。
- 对真实 iPhone Safari、iPadOS Safari 和桌面 Chrome/Firefox/WebKit 做实际检查；浏览器 viewport 模拟不能替代真机触控验收。

### 10.16 简体中文术语规范初稿

术语应建立集中 glossary，所有按钮、图表、诊断、帮助和导出文档都引用同一来源。以下是研究阶段初稿：

| English term | 推荐简体中文 | 必须区分的概念 |
|---|---|---|
| Bike Profile | 自行车档案 | 不是一次运动学分析 |
| Frame Geometry | 车架几何 | Reach/Stack 等参数 |
| Suspension Layout / Topology | 悬架结构 / 机构拓扑 | 不等于品牌营销名称 |
| Pivot | 转点 / 铰点 | 记录其所属刚体与局部坐标 |
| Revolute Joint | 转动副 | 机构约束，不只是图上的圆点 |
| Fork Travel | 前叉行程 | 与后轮行程分开 |
| Shock Stroke | 后避震器行程 | 与后轮行程分开 |
| Eye-to-eye Length | 避震器眼到眼长度 | 避震器两端安装眼的中心距 |
| Shock Compression | 避震器压缩量 | 由眼到眼长度缩短定义 |
| Rear Wheel Travel | 后轮行程 | 需注明是垂直行程还是路径位移 |
| Axle Path | 后轴轨迹 | 车架坐标系或地面坐标系必须标注 |
| Leverage Ratio | 杠杆比 | 应显示具体定义，避免与倒数的 Motion Ratio 混用 |
| Motion Ratio | 运动比 | 需显示 wheel/shock 或 shock/wheel 的分子分母定义 |
| Progression | 渐进性 | 报告计算区间和基准点 |
| Instant Centre | 瞬时中心 | 机构相对运动学概念 |
| Sprung Mass | 簧载质量 | 由悬架支撑的质量部分 |
| Unsprung Mass | 簧下质量 | 轮组及相关非簧载部件的等效质量 |
| Force–Displacement Curve | 力—位移曲线 | 用于弹簧特性 |
| Force–Velocity Curve | 力—速度曲线 | 用于阻尼特性 |
| Kinematic Playback | 运动学演示 | 指定运动路径，不模拟力学响应 |
| Dynamic Ride Simulation | 动态骑行模拟 | 根据力学方程求解时域响应 |
| Ground Coordinate System | 地面坐标系 | 与车架固定坐标系区分 |
| Frame Coordinate System | 车架坐标系 | 后悬架相对车架运动的参考系 |
| Top-out | 全伸展位置 | 悬架行程起点的明确参考姿态 |

尤其要避免一个常见误导：一些软件把 Leverage Ratio 定义为 wheel travel / shock travel，而另一些工具/用户口头上会把它的倒数称为 Motion Ratio。我们的图表标题、公式说明、导出字段都应写清楚导数或比值的分子/分母，不能只显示一个 LR/MR 缩写。


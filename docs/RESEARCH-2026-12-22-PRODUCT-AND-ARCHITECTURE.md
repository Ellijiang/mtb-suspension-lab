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
| Development of a Freeride Mountain Bike Suspension Fork (2007, Journal of Sports Engineering and Technology) | 建立非线性双气室/液压前叉模型，并接入 sprung/unsprung mass、轮胎柔顺性和变化地形输入 | 高精度 component dynamics 很复杂；空气弹簧内部结构和液压细节不能仅凭 PSI 猜出 |
| Identification and Modeling of a Mountain Bike Front Suspension Subsystem (2023, Bicycle and Motorcycle Dynamics Symposium) | 从 quarter-car / Kelvin–Voigt 前叉+轮胎模型起步，并用 impact sled 数据比较模型响应；结果说明关键参数和模型复杂度会影响拟合 | 适合作为先做前叉子系统、逐步增加参数并对照实测的路线 |
| Radial Stiffness and Damping of Mountain Bike Tires Subject to Impact (2024) | 实测多种 MTB 轮胎的冲击径向刚度/阻尼，用 Kelvin–Voigt 近似；讨论 impact 与 in-contact 两个响应区间 | 轮胎不是刚性圆轮；动态模拟应把轮胎柔顺性当成独立参数和不确定来源 |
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
- *Development of a freeride mountain bike suspension fork* (2007). DOI: https://doi.org/10.1002/jst.16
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

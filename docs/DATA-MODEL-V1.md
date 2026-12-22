# Bike Profile 数据模型 v1

**状态：** 0.8.0 domain foundation 的首版领域契约  
**代码：** src/domain/bikeProfile.ts  
**测试夹具：** src/domain/fixtures/syntheticBikeProfiles.ts

## 1. 设计目标

Bike Profile 是一辆自行车的可复用档案，不是一次运动学计算任务。它描述车辆身份、尺码、几何、悬架机构、可选配置、部件和数据来源。用户可以创建没有品牌/型号的自定义车辆；缺少的实测数据保持缺失，不用猜测值填满。

档案文档不包含账号所有者 ID、认证令牌或云同步状态。所有权和 revision 属于 repository/backend 层；因此用户导出 JSON 后不会把内部账号标识一起带走。

## 2. 对象关系

- BikeProfileDocument 拥有 FrameSize、SuspensionModel、BikeConfiguration 和 GeometryObservation。
- FrameSize 定义某个尺码和其坐标系；同一个车型可以有多个尺码。
- SuspensionModel 绑定到一个 FrameSize 和一个 CoordinateSystem2D。
- BikeConfiguration 选择一个 FrameSize、一个属于该尺码的 SuspensionModel、各类离散状态和实际安装的 ComponentInstance。
- GeometryObservation 可引用车架尺寸字段、悬架点位或某一配置中的组件规格。
- AnalysisRun 将作为独立文档保存，输入快照不可被后续档案修改。

一个 BikeProfileDocument 聚合保存档案子对象。首版不把每个几何点拆成云端独立记录：车型档案以一个版本化聚合为一致性边界；分析结果另存为不可变快照。

## 3. 核心对象

| 对象 | 责任 | 关键规则 |
|---|---|---|
| BikeProfileDocument | 用户拥有的车辆档案 | 允许真实车、自定义组车、合成研究模型 |
| BikeIdentity | 品牌、型号、年份、用途 | 身份可不完整；名称不能替代验证状态 |
| CoordinateSystem2D | 2D 车架侧视坐标定义 | +X 指向前轮，+Y 向上；长度 mm；内部角度 rad |
| FrameSize | 一个尺码及该尺码的车架几何 | 每个尺码引用自己的坐标系 |
| SuspensionModel | 对应尺码的悬架几何与拓扑 | 必须明确参考姿态与 solver adapter |
| BikeConfiguration | 尺码、悬架模型和配置状态的组合 | 几何 flip-chip 与 shock-anchor 是两个不同系统 |
| ComponentInstance | 当前配置实际安装的部件 | rear-shock 的 strokeMm/eyeToEyeLengthMm 存在组件规格中 |
| GeometryObservation | 字段/点位的来源、方法、验证状态与不确定度 | 来源和测量质量不与数值本身混为一谈 |

### 3.1 档案类型

- real-bike：记录指向真实生产车型；不代表它的 pivot coordinates 已经验证。
- custom-build：用户自己的零件组合或自定义车架。
- synthetic-study：用于研究、演示和测试的合成数据，必须始终有明显标签。

厂商公布的 reach/stack/行程，只能证明对应的公开规格；不能自动证明 pivot 点位或完整 linkage model。

### 3.2 坐标与单位

首版的机构模型为平面侧视图。坐标由 coordinateSystemId 绑定，不允许把 BB 原点、后轴原点或不同尺码的坐标直接混合。

- 默认原点：五通中心（BB）。
- 用户选择自定义原点时，必须提供 `originOffsetMm`，表示该原点在 BB 坐标系中的偏移；不能只写一个 `custom` 标签而不提供变换。
- +X：指向前轮。
- +Y：竖直向上。
- 长度：mm。
- 求解器内部角度：rad。
- FrameGeometry 中明确以 Deg 结尾的头管角/座管角字段，以度保存为车型规格；这不改变求解器内部弧度约定。
- 运动学默认参考姿态为 top-out（全伸展）。若来源姿态不是 top-out，必须设置 user-defined 并记录说明；分析结果应以该参考姿态为零点，而不是伪称全行程零点。

当前 coordinate-system kind 是 frame-side-view。地面/世界坐标系、轮胎接触和整车姿态将由后续 whole-bike scenario 单独定义，不能将现有 frame-relative axle path 叫作 ground trajectory。

### 3.3 悬架拓扑与求解器兼容

首版只给已实现、明确受限的 adapter：

- single-pivot-v1：固定主转点、top-out 后轴位置、移动/固定 shock eye。
- four-bar-coupler-axle-v1：平面四连杆；当前 rear axle attachment 固定为 coupler-local point；shock mount 可位于 crank/coupler/rocker。
- unsupported：可以保存拓扑描述，但 solverAdapter 必须为 null，不能启动计算。

不能因数据类型能容纳某个拓扑，就宣称 solver 已支持它。六连杆、滑动副、任意刚体附件、四连杆非 coupler 后轴和 3D 机构均不在当前计算承诺里。

### 3.4 组件与配置状态

Rear shock 的 eye-to-eye 和 stroke 属于 ComponentInstance.specifications，不是复制到每个悬架几何模型里的第二份事实。当前建议 key：

- 后避震器：eyeToEyeLengthMm、strokeMm。
- 前叉：travelMm、axleToCrownMm、offsetMm。
- 车轮/轮胎：nominalDiameterIn、measuredOuterDiameterMm、widthMm。
- 组件重量：massG。

specifications 允许保留供应商或用户定义的额外键；值仅接受 string、finite number、boolean 或 null。键缺失代表“未记录/未知”；null 表示这个属性已明确记录为不适用。不得用 0 代表未知。

stateSelections 使用稳定 systemId，例如 geometry-flip-chip 和 shock-anchor。同一个 configuration 中每个 systemId 只能选择一个 position。两个系统不可合并成一个模糊的 high/low 布尔值。

### 3.5 来源与可信度

每条 GeometryObservation 指向一个 frame dimension、suspension point 或 component specification，并记录：

- source kind：厂商资料、直接测量、第三方测量、标定照片、曲线数字化、用户输入、推算或合成。
- method：具体使用的方法。
- verification：verified、unverified 或 estimated。
- uncertainty：非负数值及显式单位（mm、deg 或 percent）。
- 来源标题/链接、发布日期、观测日期和说明。

特别规则：照片标定和曲线数字化不是 OEM CAD。即使几何拟合后视觉上很吻合，也必须保留方法和不确定度。

## 4. JSON 版本与兼容策略

文档根部固定：

- documentType = mtb-suspension-lab/bike-profile
- schemaVersion = 1

运行时验证器 validateBikeProfile() 返回带路径的错误；isBikeProfileDocument() 提供类型保护。验证器不会清洗或剥离未知扩展字段，避免应用重新导出时静默丢弃数据。

已知不支持的 schemaVersion 必须明确拒绝。不能把未来版本当作 v1 继续保存。未知拓扑可以在 v1 中作为 unsupported 草稿保存，但不能被强制转换成 Single Pivot 或 Four-bar。

JSON Schema draft 2020-12 文件已提交为 `schemas/bike-profile.v1.schema.json`。自动化测试会解析 schema 并核对 documentType/schemaVersion；引用关系、跨对象一致性和唯一性由 TypeScript runtime validator 负责。Schema 是文件结构契约，runtime validator 是领域一致性契约，两者职责不同。

## 5. Legacy ProjectDocument v1 迁移

旧的 ProjectDocument 表达的是一个运动学工作区，包含机制、扫掠角度和求解器输入；它不是完整自行车档案。

migrateProjectV1ToStandaloneStudy() 执行以下操作：

1. 先用旧版 validator 检查完整源文档。
2. 将旧项目包装为 mtb-suspension-lab/standalone-study。
3. 保留原 id 作为 source.legacyId，用确定性的新 study id 避免与旧项目命名空间混淆。
4. 保留机制、扫掠角、所有模型参数、原创建/更新时间。
5. 保存完整 legacySnapshot，便于审计和未来反向兼容。
6. 不生成 BikeProfile，不虚构品牌、尺码、组件或车架几何。

旧数据不完整或版本未知时，迁移返回错误且不生成半成品。导入器不应覆盖原始 ProjectDocument。

## 6. AnalysisRun v1 — 不可变分析快照

首版已在 `src/domain/analysisRun.ts` 实现 `KinematicAnalysisRunDocument`，它是与 BikeProfile 分离的独立文档：

- 来源：profile id、保存 revision 和来源档案名称；独立研究可以使用 null 来源。
- 输入快照：所选坐标系、尺码、配置、悬架模型、相关 GeometryObservation、实际送入 solver 的完整参数和明确假设。
- 求解器信息：具体 adapter id 与调用方提供的精确 solver source revision。
- 指标定义：指标 id、名称、单位、分子/分母说明和 definition version。
- 结果：区分 Single Pivot 与 Four-bar，保存完整采样结果、诊断和机构闭合数据。

`createKinematicAnalysisRun()` 会复制所选数据形成独立快照，并调用现有求解器。运行结果即使包含求解器诊断也可以被保存，不会把失败状态包装成成功。当前记录明确指出它是 frame-relative 平面运动学，不包括弹簧力、阻尼力、轮胎柔度或时域整车动力学。

Validator 会检查输入模型与所选 topology/尺码/配置/坐标系的关系、shock stroke 与选定组件是否一致、solver adapter 是否匹配，以及结果 model id 和有限数值。BikeProfile 后续修改不应改变已经生成的分析快照。

AnalysisRun v1 已拥有独立 JSON Schema（`schemas/analysis-run.v1.schema.json`）、经过 runtime validator 校验的 JSON import/export、create-only IndexedDB repository、Bike Garage 内的历史记录/导出界面。保存时要求精确 40 位十六进制 Git commit SHA；未带源码版本的开发构建会拒绝生成可声称可复现的分析记录。

## 7. 首批自动化验收

测试覆盖：

- `bikeProfile.test.ts`：多尺码、独立配置系统、Single Pivot/Four-bar adapter、未知版本拒绝、引用一致性、重复状态、无穷值、不确定度、自定义坐标变换及扩展字段保留。
- `buildKinematicsModel.test.ts`：从两个拓扑 fixture 构建真实 solver 输入并求解；拒绝未知行程/拓扑/参考姿态。
- `indexedDbBikeProfileRepository.test.ts`：多档案读写、revision 冲突、并发创建、删除冲突和无效数据拦截。
- `bikeProfileJson.test.ts`：JSON 往返、扩展字段保留、非法 JSON 和未知版本拒绝。
- `standaloneStudy.test.ts`：两种旧机构迁移、输入完整性、拒绝未知版本和迁移后快照一致性。
- `analysisRun.test.ts`：独立快照、两个求解器、结果完整性、版本/机构匹配、来源 revision 和 exact commit SHA。
- `analysisRunJson.test.ts`：AnalysisRun JSON round-trip、错误/未知版本拒绝和独立 JSON Schema 契约。
- `indexedDbAnalysisRunRepository.test.ts`：不可覆盖保存、读取、列表、筛选和删除。

GitHub Actions Run #203（ID `51101997425`）在 commit `a948c35e436619bd582c644e58a512a460fa91fc` 全部通过：81 unit tests + 10 Chromium E2E；包含完整 Bike Garage → suspension setup → solver → AnalysisRun save/export 浏览器流程。

测试夹具明确标记为 synthetic；不是任何厂商车型数据。

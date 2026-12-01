# TODO

图例：`[ ]` 未开始 · `[~]` 进行中 · `[x]` 已完成并验证（编译 + 测试通过）

- [~] 可选的结构化商品筛选及真实SKU规格联动：稳定筛选ID与显示名、版本化管理及公开分页/分站可见性已接线；目录筛选与真实SKU联动已接线并通过本机手机/桌面浏览验收，来源发布接线及最终候选发布继续；现有商品及其他上游保留兼容。见[实现与验收契约](catalog-facets.md)，不得把领域基础检查当作已接API或已上线。

- [x] 分销商商品定价列表与编辑区显示本分站生效代理价，统一“成本价 / 售价”文案并验证多 SKU 价格范围（前台 200 项测试、构建及发布流水线 Rust 全量检查通过）。
- [x] 分销商品配置用用户名/邮箱和商品名称搜索选择，支持未建规则的分站直接配置，并更新手册（管理端类型检查、lint、测试、构建与手册构建通过）
- [x] 修复 Safari 中分销商及商品搜索结果无法通过鼠标选中，并增大候选列表的可点击区域和层级（管理端类型检查、lint、测试、构建通过）

- [x] 手机底栏可展开商品分类并跳转至所选分类。
- [x] 支持按分类配置公开服务标识，仅查找对应的续费商品。
- [x] 将续费查找和原资源交接改为可选的通用转换器协议，商城按绑定和订单归属分派。

## M0 基础设施
> 已完成：60 张表由 GORM schema 自动生成 sea-orm 实体（`backend/scripts/gen_entities.py`），entity-first 同步已在 SQLite 验证；分类模块作为参考实现打通 entity→repo→service→api→集成测试。
- [x] backend workspace：7 个 crate、workspace lints/deps、rustfmt/clippy 配置
- [x] zs-shared：Amount(Decimal 字符串序列化)、LocalizedText、Pagination、serial(订单号)、AES-GCM、HMAC 签名、Clock
- [x] 配置加载（config.yml + 环境变量覆盖，三密钥校验）、tracing 日志
- [x] 数据库连接（sqlite/mysql/postgres 按 URL 选择，sqlite WAL）、zs-migration 框架
- [x] zs-api：响应信封、ApiError、i18n 消息表（zh-CN/zh-TW/en-US）、X-Lang 解析、RequestId、CORS、/health
- [x] DB 任务队列：jobs 表、入队/延迟/重试、worker、定时任务调度
- [x] 缓存与限流（进程内 RateLimiter、public config / 仪表盘 / 租户缓存；Redis 可选未接入）
- [x] storefront 脚手架：Vite + Vue3 TSX + Tailwind v4 + Pinia + Router + i18n + API client
- [x] admin 脚手架：同上
- [x] 二次元设计系统（两端各一份）：theme.css token、按钮/输入/卡片/徽章/弹窗/表格/分页/Toast/Confirm/Select/Switch/Tabs

## 并行分工
- 后端组开发中：identity、content、catalog+marketing、payment(渠道/网关)、dashboard、reseller、notify。
- 已完成：identity、content、catalog+marketing、reseller、dashboard、payment(渠道/网关/回调)。全部后端组已完成（order 最后完成）。notify、wallet+affiliate、第三方登录已完成。
- 全部后端组均已启动。
- 前端：storefront、admin 均已完成（对接原 Go 后端验证）；待 Rust 后端完成后联调复测。
- [x] 原项目 bug 修复史分析 → docs/reference/bugfix-lessons.md（215 条教训、217 个必测用例，第 21 节回归清单）。

## M1 身份与权限
> identity agent 已完成（34 个集成测试，标注 AUTH/ADM/RISK/DB 教训编号）；全工作区门禁已在 M12 与 M14 复跑。Telegram/Google 登录见 M8。
- [x] 迁移：admins, users, user_oauth_identities, email_verify_codes, user_login_logs, admin_login_logs, casbin_rule, authz_audit_logs, settings
- [x] 管理员登录 / JWT(HS256, token_version) / 默认管理员引导 / 登录限流
- [x] TOTP 2FA：setup/enable/disable/恢复码/挑战 token（管理员 + 用户）
- [x] Casbin RBAC：模型、内置 6 角色种子、权限目录（由路由表生成）、/admin/authz/* 全部接口、审计日志
- [x] 用户注册/登录/忘记密码/邮件验证码（SMTP，lettre）
- [x] 验证码：图形验证码 + Turnstile，按场景开关
- [x] /me 系列：资料、改密、改邮箱、登录日志
- [x] 合规确认（compliance status/acknowledge + 中间件）
- [x] CLI：admin list-admins / reset-password / reset-2fa

## M2 设置与内容
> content agent 已完成（22 个集成测试，覆盖 SET-01~04、UPL-01/03/04/05、DB-01）；自定义回调路由和公告 HTML 前端净化已在后续阶段完成。
- [x] settings 服务 + 20 个 key 的默认值与规范化 + 专用设置接口（smtp/captcha/telegram-auth/google-auth/affiliate/order-email-template/notification-center/telegram-bot）
- [x] /public/config（含缓存、server_time、tenant、theme 扩展）
- [x] 上传（校验类型/尺寸/像素）+ media 表 + 素材库接口 + /uploads 静态服务
- [x] 商品分类（树，已完成）、文章、文章分类、文章关联商品、Banner：admin CRUD + public 接口
- [x] 商品分类编辑弹窗补齐启用/停用开关，保存时同步分类状态（管理端 typecheck/lint、262 项测试与构建通过）

## M3 商品目录
> catalog agent 已完成（45 个测试，覆盖 ORD/DLV/PRC 教训；暴露 CatalogOrdering、CouponLedger、GiftCardRedeemer、会员升级钩子给 order/wallet 组）。分销租户目录覆盖和 MySQL/PostgreSQL 并发验证已在 M6/M12 完成。
- [x] 迁移：categories, products, product_skus, member_level_prices, card_secrets, card_secret_batches
- [x] 商品 admin CRUD / PATCH / 批量操作 / 批发价
- [x] 库存策略（manual/auto/upstream、展示模式 exact/status/range/hidden）
- [x] public 商品列表/详情（促销价、会员价、批发价、库存状态）
- [x] 卡密：批量添加、CSV/TXT 导入、列表、统计、批次、状态、导出、导出可用并删除

## M4 交易核心
> order agent 已完成（20 个端到端测试 + 单测；覆盖 ORD/PAY/PRC/DLV/RFD/RISK/UPS 相关教训；结算接入钱包充值、推广、分销、上游采购）。
- [x] 迁移：cart_items, orders, order_items, order_refund_records, order_risk_lock_keys, fulfillments, payment_channels, payments, coupons, coupon_usages, promotions
- [x] 定价引擎（活动价 → 批发价取低 → 会员价 → 优惠券分摊）+ 单测
- [x] 订单风控（IP 黑名单、待支付上限、限流）
- [x] 订单库存占用时机可配置（付款成功后才占库存）；支付后库存不足保留收款事实并转人工处理；游客推荐每 IP 一笔，三库回归通过。
- [x] 订单创建（父子单、卡密预留、库存预留、优惠券占用）、预览、列表、详情、取消、统计
- [x] 游客订单（Guest 认证头）
- [x] 支付：渠道 CRUD、可用渠道筛选、手续费策略、创建支付、钱包抵扣、capture、latest
- [x] 支付网关：epay、epusdt、bepusdt、tokenpay、okpay、dujiaopay、alipay、wechat v3、paypal、stripe（114 测试，与 Go 字节级比对，覆盖 PAY 43 条教训）
- [x] 汇付支付宝聚合正扫：支持无需托管项目的真实二维码下单、查单、验签回调与退款，并完成小额实付验收（v0.1.21；正式店铺订单 DJ20261012163841819598，支付记录 39，¥0.01 已成功，订单进入人工交付）
- [x] 汇付 Go SDK 实单退款验证：`ZST20261012131210183915B0E8` 已支付 ¥0.01；退款流水 `ZSR20261014011456`，提交与官方退款查询均为 `S`、退款 ¥0.01。
- [x] 独立 Rust `huifu-pay` SDK 加入聚合正扫退款/查询及签名、金额、日期、幂等边界测试；Store 网关固定 SDK Git 提交 `cdc4a08`。SDK 格式、Clippy、测试、打包及 Store `v0.1.32` 全量门禁通过。
- [x] AI Top-up 增加专用 Token 鉴权的幂等退款准备/确认/撤销接口；事务内锁卡与充值任务，准备后拒绝核销，成功后标记退款失效原因并释放安全可释放的上游绑定。`v0.2.35` 发布流水线完成 SQLite/MySQL/PostgreSQL 测试、Clippy、构建与冒烟检查，已部署且健康；该线上测试订单没有卡密绑定。
- [x] Store 原路退款接入转换器准备/确认/撤销及持久重试；按渠道能力只对支持的金额执行自动退款，不支持的渠道走人工退款且沿用同一套卡密锁定/失效/解绑定流程。人工退款先锁卡，客服原路转回并填写外部流水号后才落资金记录；未转账可取消并解锁，取消和确认互斥且可断点重试；未确认时阻止发货及其他退款。资格校验覆盖已使用、处理中、未知、多卡/部分退款、失联、金额与商户/订单不匹配；并发退款与充值测试证明不能双得。`v0.1.33` 全量 Rust 门禁及发布构建通过。
- [x] 管理后台“退款”与买家自助退款共用同一服务和状态机；支持自动退款的渠道由管理员点击也直接原路退款，不支持的由客服线下退款确认后在后台完成记录；验证权限、重复点击和同一订单买家/管理员并发。管理端类型检查、Lint、255 个测试和构建通过。
- [x] 买家订单详情增加“买错或不用了可申请退款，原路返回”的说明；支持自动退款的渠道提供自助申请并直接执行，其他渠道只显示“联系客服申请人工退款”及联系方式；前后台展示真实状态并测试申请幂等、权限与多语言。前台类型检查、Lint、197 个测试和构建通过；网关终态失败后买家 API 也转人工核查。
- [~] 正式店铺自动原路退款验收：Store `v0.1.33` 与 AI Top-up `v0.2.35` 已部署且健康；订单 `DJ20261012163841819598`（支付 39，¥0.01，未交付）预检通过。退款流水 `R311791921348874` 仅提交一次并按同一流水查询，汇付最终 `F` / 银行码 `203`（商户可用余额不足）；Store 无退款资金记录，订单未退款，买家模式已转“联系客服”。待商户余额恢复后由管理员复核重试并完成成功态三方核对；无卡密绑定时无需解绑定。
- [x] 统一回调入口 + webhook + 自定义回调路由
- [x] 支付成功分发：订单状态、自动发货任务、通知、会员升级、返利、分润
- [x] 超时取消任务（释放卡密/库存/优惠券/钱包）
- [x] 发货：自动发卡、人工发货、发货内容下载
- [x] 退款：退回钱包、手动退款、记录、订单状态
- [x] 订单邮件模板与发送任务
- [x] 优惠券、活动价 admin CRUD

## M5 用户资产
- [x] 钱包：账户、流水、充值单、充值支付、超时过期、admin 调账（网关回调入账由 order agent 接入 recharge_settlement）
- [x] 礼品卡：生成、列表、编辑、批量状态、导出、兑换（事务，并发只成功一次）
- [x] 会员等级：CRUD、默认等级、backfill、自动升级、会员价
- [x] 推广返利：开通、点击、佣金计算、确认任务、提现与审核、admin 接口

## M6 分销商
> reseller agent 已完成（41 domain + 10 app + 30 集成测试，覆盖 RSL-01~10）。下单侧（快照、分润记账、退款扣回、禁用优惠券）已由 order 组接入；MySQL 唯一索引方案已在 M12 验证。
- [x] 未配置分站售价时默认使用主站 SKU 售价，保留代理价作为结算基准，并校验展示、预览、下单金额一致。
- [x] 主站与分站客服增加微信/QQ及群二维码上传、展示和租户隔离；分站支付宝/微信提现增加收款姓名与二维码上传、移动端管理，并完成测试与文档。
- [x] 迁移：reseller_* 9 张表
- [x] 申请/审核/禁用/恢复、系统子域名、自定义域名验证
- [x] 租户中间件（Host 解析 + 缓存）与 public/config 覆盖
- [x] 站点配置、商品上架与加价规则、预览
- [x] 分润快照、账本、结算确认任务、余额账户、提现
- [x] 分销运营概览/财务统计
- [x] 可选反向代理域名准入与有效域名清单（Caddy / Nginx）
- [x] 分站自定义域名审核模式（后台人工/自动），部署文档与回归测试
- [x] 分销商自行设置模板和配色，验证主站、其他分站及同分站多域名的配置隔离；手机端菜单入口清晰可见
- [x] 分站商品详情与交付使用说明可单独覆盖，未设置时继承主站
- [x] 主站脚本区分全局与仅主站；分站独立脚本在隔离区域运行，未配置时不继承仅主站脚本
- [x] 清理非对接场景中残留的 Dujiao 文案、示例链接和 Telegram 授权购买入口
- [x] 订单详情导出订单编号、完整交付内容和使用说明的 TXT；解释并避免子订单商品明细重复展示

## M7 对接
> integration agent 已完成（37 集成 + 42 单元测试，覆盖 12 条高严重度 UPS 教训）。上游下单 UpstreamOrdering 与采购交付 ProcurementLifecycle 已由 order 组实现并通过联调回归。
- [x] API 凭证：申请/审核/启停/重置
- [x] 上游 API（/api/v1/upstream/*，HMAC 鉴权）
- [x] 站点连接（加密密钥、ping、加价）、商品映射导入/同步、库存同步任务
- [x] 采购单：提交、轮询、回调、重试、取消
- [x] 下游回调任务
- [x] 对账任务与明细处理

## M8 Telegram 与通知
- [x] 通知中心：邮件/Telegram/飞书、场景模板、去重、日志、测试发送、告警检查任务
- [x] Channel API（/api/v1/channel/*）+ channel_clients 管理（含订单/支付/钱包/推广渠道端点）
- [x] Telegram Bot 配置、运行状态、群发任务（与原项目一致不提供群发 DELETE）
- [x] Telegram 登录（widget/OIDC/MiniApp）与绑定；Google 登录与绑定（25 个测试，覆盖 AUTH-01~05/07，签名与 Go 向量一致）

## M9 仪表盘与杂项
- [x] 仪表盘 overview/trends/rankings/inventory-alerts
- [x] 用户管理 admin 接口（列表、详情、批量状态、优惠券使用、解绑、重置 2FA；钱包归 wallet 组）
- [x] sitemap.xml / robots.txt、系统版本接口
- [x] 广告位接口（返回空实现）

## M10 用户前台 UI（storefront）
> 已完成并先后对接原 Go 与 Rust 后端验证；Rust 端到端复测见 M12，接续审计后为 166 个前台单测。
- [x] 布局：Navbar、Footer、MobileBottomNav、BackToTop、公告弹窗、主题/语言切换、看板娘与樱花特效
- [x] 首页（Banner 轮播、精选商品、最新动态；卡片/列表模式）
- [x] 商品列表 / 分类 / 商品详情 / 快速购买
- [x] 购物车 / 结算（人工表单、优惠券、游客模式、验证码、钱包抵扣、渠道选择）
- [x] 支付页（二维码、跳转、加密货币、轮询、结果）
- [x] 订单详情 / 游客查单 / 充值单详情
- [x] 博客 / 公告 / 文章详情 / 关于 / 服务条款 / 隐私政策 / 404
- [x] 登录（含 2FA）/ 注册 / 忘记密码 / Telegram 与 Google 回调
- [x] 个人中心：概览、订单、钱包、推广、礼品卡、安全、API、资料
- [x] 分销商控制台：概览、申请、域名、站点、商品、订单、财务、流水、提现

- [x] 打磨：首页 Hero 加入看板娘（theme.mascot_image / 内置 SVG）
- [x] 店面模板生效与扩展、快捷配色、首页横幅及页脚区块显示开关
- [x] 修正 src/api/reseller.ts：product-settings 列表类型与 keyword/configured 过滤参数

## M11 管理后台 UI（admin）
> 已完成并先后对接原 Go 与 Rust 后端验证；Rust 端到端复测见 M12，接续审计后为 237 个后台单测。
- [x] 登录（验证码、2FA）、布局（侧边栏按权限过滤、搜索、折叠、主题、语言）、403、合规确认
- [x] 仪表盘
- [x] 商品：分类、商品（编辑弹窗、SKU、人工表单构建器、富文本）、卡密库存/导入/导出、批发价
- [x] 订单：列表、详情、发货、退款、退款记录、风控
- [x] 支付：渠道（按网关的配置表单）、支付记录、回调路由
- [x] 用户：列表、详情、钱包充值、钱包配置、登录日志、会员等级
- [x] 内容：文章、文章分类、Banner、素材库、公告
- [x] 营销：优惠券、活动价、礼品卡
- [x] 推广返利：设置、用户、佣金、提现
- [x] 分销商：概览、审核、详情、域名、站点配置、商品配置、流水、余额、提现
- [x] 对接：站点连接、商品映射、采购单、对账、API 凭证
- [x] Telegram Bot：概览、设置、帮助中心、菜单、状态、客户端、群发
- [x] 系统：站点设置 13 个标签页（含主题自定义）、通知中心、权限管理、权限审计、安全设置
- [x] 打磨：登录页语言选择框显示语言名称（简体中文/繁體中文/English）而非 zh-CN

## M12 联调与验收
- [x] 全工作区门禁：cargo fmt / clippy -D warnings 全绿；SQLite 全量 870 通过（唯一失败为测试时间竞态，已修）
- [x] bugfix-lessons.md 第 21 节回归清单：91 条“高”全部有测试并通过；中 68/85、低 24/39 覆盖（docs/reference/regression-coverage.md）；修复 3 个真 bug（示例密钥可启动、信任全网代理、导航 javascript: XSS）；中项后续补测至 77/85（剩余均为前端交互类）；参数校验提示 99 个接口与原版一致；HTTP 连接级超时（header 10s/1MB/idle 120s）
- [x] 契约比对脚本（原项目 vs 新项目）并修复差异（`backend/scripts/contract-diff/`，报告 `docs/reference/contract-diff-report.md`）
- [x] Playwright E2E（e2e/，14 个用例全过，前端对接 Rust 后端；修复 SQLite 多连接锁导致不发货、支付渠道缓存不刷新）：游客下单→回调→发卡；会员下单/充值/礼品卡；后台 CRUD
- [x] MySQL / PostgreSQL 验证：冒烟脚本三库通过；全量集成测试 SQLite 898 / PG 295 / MySQL 315 通过，复测剩余失败项均已修复（含 MySQL 风控锁 `do_nothing` 生成非法 SQL → 开启风控后游客无法下单）。修复的真 bug：sea-orm 二次同步删自定义唯一索引导致重启失败；PG 搜索 `?` 占位符语法错误；MySQL 时间列秒级精度导致改密/2FA 后新令牌被判失效（改 DATETIME(6)，按表合并 ALTER）；MySQL `ON DUPLICATE KEY` + FOUND_ROWS 导致幂等插入失效（insert_if_absent）
- [x] 新旧项目截图逐页比对：88 页全部对照（docs/reference/ui-comparison.md，新截图 docs/reference/screenshots-new/），修复 12 页信息结构差异（前台 4、后台 8），E2E 14/14 仍通过
- [x] README：部署、配置、切换数据库、构建、测试（README.md）

## M13 zebra-store 对接协议
> 协议规范 `docs/protocol/zebra-store-v1.md`（已按实现更新），请求/响应示例 `docs/protocol/zebra-store-v1-examples.md`（端到端测试捕获）。采购方按适配器模式实现（`docs/BACKEND_GUIDE.md` §9）。
- [x] 共享原语 `zs_shared::zs`：规范化签名（HMAC-SHA256 + SHA-256 摘要 + nonce，固定向量单测）、交付加密 AES-256-GCM（往返/篡改单测）、连接码 `zsc1_` 编解码
- [x] 适配器架构：协议无关端口 `SupplierAdapter` / `UpstreamClient` + 能力标志（统一能力 ID）、`AdapterRegistry`（dujiao-next / zebra-store 两个适配器各一行注册）、核心服务（同步、导入、采购、入站事件）不含协议分支；测试内注册的第三个内存适配器证明核心与协议无关
- [x] 供货方 `/api/v1/zs/*`：签名 + nonce 防重放（数据库，多实例共享）、双密钥轮换（首次使用新密钥晋升 / 7 天自动晋升，dujiao-next 接口同样生效）、握手、分类、商品游标列表/单品（含 `version`）、变更流（15 s 快照比对任务，独立端口读取商品/SKU/卡密可售库存）、Webhook 注册 + 签名事件出站与重试（30 s/2 min/10 min/1 h/6 h）、报价锁价（复用订单组定价）、多商品幂等下单（`Idempotency-Key` + `downstream_order_no`，父子订单，钱包扣款）、查单/列表/取消、加密交付、订单状态事件（IntegrationOrderEvents 钩子）、`account.balance_low`、统一错误对象与 HTTP 状态码、每 Key 120 次/分钟限流
- [x] 采购方：`ZebraStoreClient`（`protocol = "zebra-store"`）、建连/修改/测试时握手并保存能力、结算货币、同步方式、Webhook 状态（失败不阻止保存）、变更游标驱动的增量同步（无游标或 410 回退全量）、自动注册 `/api/v1/zs/events`、报价 + `Idempotency-Key = procurement:{id}` + 交付解密后走原履约、事件接收（`ZS-Key` 找连接、验签、事件 id 去重、状态机与所属校验 UPS-02/03）
- [x] 新表（`entity/extra/`）：`api_credential_rotations`、`api_request_nonces`、`zs_change_log`、`zs_catalog_snapshots`、`zs_webhooks`、`zs_webhook_events`、`zs_quotes`、`zs_order_requests`、`integration_connection_states`、`integration_processed_events`（唯一键均由实体声明，无迁移自定义索引）
- [x] 前端接口：`GET /api-credential`（`rotation_pending`/`rotation_expires_at`/`protocols`）、`POST /api-credential/connection-code`、`POST /api-credential/rotate`；管理端 `GET /admin/site-connections/protocols`、`POST …/parse-code`、`POST …/handshake`，连接列表/详情含 `protocol`/`features`/`capabilities`/`supplier_currency`/`sync_mode`/`last_change_seq`/`webhook_status`/`handshake_error`/`extra`；RBAC 种子与三语消息已补
- [x] 配置 `integration.allow_private_addresses`（默认 false，环境变量 `ZS__INTEGRATION__ALLOW_PRIVATE_ADDRESSES`，启用时启动告警；两种模式都不跟随重定向）
- [x] 测试：两个实例同进程端到端（连接码→握手→导入→改价/补货/删除→变更流+Webhook→映射更新；采购→报价→下单→自动发卡→加密交付事件→本地交付；幂等重试、402、409 quote_expired、422 idempotency_conflict、nonce 重放 401、密钥轮换与到期晋升、410 回退全量、事件重复投递去重）、SSRF 生产策略拒绝、私网开关与重定向、握手失败仍保存、第三适配器；SQLite / PostgreSQL / MySQL 均通过

## M14 接续审计（2026-09-27）
- [x] 核实历史 QA 与未覆盖回归项，修复旧购物车未知库存被当成零库存的问题，补齐价格刷新、库存、游客存储受限测试。
- [x] 补齐 regression-coverage.md 中全部缺失/部分覆盖项并按实际行为更新审计：中严重度 83/85 覆盖（2 项 N/A），低严重度 38/39 覆盖（1 项 N/A），其余无缺失或部分覆盖。
- [x] 完成最终门禁与三库回归；修复 E2E 新建数据库仍复用旧状态文件的问题，并在独立前端代理下复跑 Playwright 14/14 通过。

## M15 文档与发布（2026-09-27）
- [x] 清查源码、文档与 Git 身份，移除旧的个人姓名与邮箱；仓库提交身份设为 `noxue` 的 GitHub noreply 地址。
- [x] 将 89 张已验收的真实应用截图整理进用户手册；6 张依赖独立宝塔面板的截图明确列为外部环境采集项，正文不再产生损坏图片。
- [x] 为五种店铺模板补齐首页和商品列表实图，同步 README 与用户手册。
- [x] 构建并检查手册、发布到服务器，验证线上文档、实验环境与 7 条跨站订单链路。

## M16 卡密转换器（已完成，2026-09-30）
> 当前设计（2026-10-11）：每个第三方程序配置一条可复用的转换器连接；商品/SKU 仅绑定连接并配置自定义 extra，不依赖类型发现。商品选择器展示本地商品/SKU 和上游来源供管理员辨认；手动导入卡密可用批次备注标记来源。只要商品/SKU 配置了转换器，该商品的购买交付就走转换器；未配置则保持现有交付行为。
- 转换失败恢复规则：供应商确认采购成功后，先将上游交付持久化为内部待转换内容，再运行转换；转换失败只重试转换，绝不重新提交上游采购。保持订单处理中；转换器恢复健康时立即唤醒同一幂等转换任务，成功后才保存正式交付、完成订单并通知买家。永久类型错误/重试耗尽转人工处理，修复配置后可重试原任务。任何外部买家接口都不能读到内部待转换内容。
- [x] 协议和 AI Top-up 专用令牌、幂等转换端点；补充字段校验和配置说明
- [x] 管理后台转换器菜单：共享程序连接、健康检查；商品/SKU 绑定连接与 extra，展示本地/上游来源
- [x] 减少手工输入：订单/站点/商品/SKU/数量作为可选变量；extra 表单、条件规则、高级 JSON 双向同步、请求预览和复制已有商品配置
- [ ] 后续可选增强（不属于本次验收）：按商品名称/类别给出绑定建议，由管理员确认
- [x] 自动发货、本地库存、上游采购和管理员手动卡密发货在完成/保存前转换；转换期间不向买家、邮件、下游接口或回调暴露原始卡密，幂等保存唯一结果
- [x] 每分钟健康探测、故障/恢复通知、转换事件日志；恢复后自动唤醒已持久化的本地/上游待转换订单
- [x] 管理首页显示异常转换器名称、最近错误/探测时间及影响商品数，并可跳转管理
- [x] 管理首页显示待转换订单数量，并分别链接到本地订单和上游采购订单处理页
- [x] 多卡数量、类型错配、失败重试、重复请求及本地/上游商品路径的边界与端到端测试
- [x] 中英文协议和后台配置/恢复说明完善
- [x] Zebra Store v0.1.11、ai-top-up v0.2.9 分别通过当时的发布门禁并部署到线上；验证两个服务健康、嵌入式管理页面及专用令牌权限边界
- [x] 后续改进（2026-10-11）：AI Top-up 读取 `extra.provider` 并据此选 P1/P2；Store 的通用 extra 编辑器支持表单、订单变量和双向同步的高级 JSON 模式。
- [x] 简化卡密转换器为单一协议：移除 JSON 版本字段，版本仅保留在 URL 路径，并以中文协议文档作为默认入口。
- [x] 收敛转换请求顶层为 `order_no`、卡密 `items` 和用户自定义字段名的 `extra`；订单号作为幂等依据，站点/商品等上下文只在选择变量后写入 extra。

- [x] 移除类型发现依赖：Store 按商品/SKU 配置任意 extra 字段及条件，AI Top-up 仅按自身约定读取 category/provider；转换请求顶层严格三字段。
- [x] extra 契约和依赖复核：前端表单/高级模式的变量与规则共用契约清单；Rust 测试覆盖替换、JSON 转义、边界及条件分支；商品/SKU 删除清理绑定，管理页打开/刷新时检查变更后的商品、SKU、站点、上游与转换器。
- [x] Zebra Store v0.1.19 与 AI Top-up v0.2.23 已通过本地及 Release 门禁并部署到线上；验证两个域名的健康检查、后台页面、Store 公共配置、转换器认证边界及旧类型发现接口移除。生产验证没有提交真实卡密。

## M17 人工收款码支付
- [x] 人工渠道支付宝/微信双选与各自收款码、单选通知、Telegram 多账号绑定及二维码、逐字段校验；在本地浏览器验证多渠道下单和支付体验。
- [x] 移除从 Dujiao-Next 参考界面带来的合规确认弹窗、跳转及后端业务拦截；保留管理员登录和 RBAC 权限检查。
- [x] 微信/支付宝收款码渠道、活跃订单唯一金额、通知与测试发送、管理员确认及关闭订单人工处理、前后台界面、接口文档与集成验证。
- [x] 买家付款异常反馈：姓名、问题类型与说明，向收款渠道管理员发送核对提示；会员和游客均可提交。
- [x] 手动导入卡密的批次备注参与转换器变量与条件匹配，保留多卡来源的正确对应关系。

## M18 AI Top-up 双来源商品
- [x] 同一商品优先预占备注为 `p1` 的本地导入卡密；数量不足时走 P2 上游采购，并确保来源规则只发送对应的 `provider`。
- [x] 本地假 P1/P2 上游与真实 AI Top-up 联动测试：商城购买获得系统卡密、AI Top-up 充值请求命中正确上游。
- [x] 配置线上转换器和支持的商品绑定，验证健康与来源规则；订单交付在本地真实 AI Top-up 与假上游联动中验证，操作文档已更新。

## M19 五款 ChatGPT 商品与 P3 来源
- [x] 录入 Go、Plus、Pro 5X、Pro 10X、Pro Max 25X 的图片与自有平台文案；无库存时保持不可购买，Pro Max 暂不绑定不支持的转换器类型。
- [x] 给可转换的商品配置 P1/P2/P3 来源规则，验证 AI Top-up P3 端点及线上健康状态。
- [x] 已生成的系统卡密导入时独立标记，交付跳过转换器；线上已验证 P1/Go、P2/Plus、P3/Pro 5X 导入、购买、交付及渠道/类型识别，回归测试覆盖同一订单混合系统卡密和原始卡密。真实 P3/Go 上游卡密已提交兑换；因测试账号无法开通而失败，系统卡密和上游卡密均恢复未使用、解绑。

## 品牌 Logo 亮暗主题
- [x] 后台分别配置普通与深色主题 Logo；前台切换主题时选择对应图片，留空回退普通 Logo，更新文档并验证。
- [x] 首次加载站点配置期间显示中性骨架，配置到达后再渲染标题、模板与主题配色；加载失败可重试。

## M20 分站独立代理底价
- [x] 统一 SKU 代理底价及分站商品/SKU 覆盖价的实体、仓储、DTO 和配置界面；空值继承统一价格。
- [x] 所有代理底价不低于 SKU 成本价；分站售价可低于主站售价但不可低于有效代理底价，展示、预览、下单、利润快照同源。
- [x] 普通分站不能设置或擦除管理员覆盖价；覆盖不同分站、成本变更、SKU 优先级、完整结账和三种数据库回归，前后端门禁通过。

## M21 运营返利与功能入口
- [x] 推广佣金按订单利润计算，扣除商品成本、支付手续费和分站分润；验证零利润及低利润订单。
- [x] 个人中心菜单跟随推广、分站总开关显示，并阻止关闭功能的直达页面。
- [x] 设置线上返利比例与参与商品，构建部署并核验。

## M22 个人自动化 API Key
- [x] 管理员和普通用户自助生成、轮换、删除个人 API Key；用 Key 换取原有 Bearer Token，沿用账号权限并验证撤销、越权和限流（合并最新发布版本后，后端 1140 项测试通过、1 项既有测试跳过；后台 270 项、前台 200 项测试与构建通过）。

## M23 上游商品本地库存优先
- [x] 上游导入商品支持导入本地卡密；按 SKU 优先销售本地库存，单笔不足时拆分本地与上游交付，只采购缺额，保留定价/优惠/分站分润并覆盖取消与并发回归（支持下单预占/付款占库存，静态检查、全量测试与构建通过）。

## M24 支付失败原因与本次完整部署
- [x] 保留网关可信支付失败原因展示，与个人 API Key、本地库存优先一起集成最新已发布改进，完成全量验证和正式部署（源码 `6261c15`，镜像 `workspace-20261026-api-local-first-r2`）；服务器 PostgreSQL 独立验收通过，正式服务健康、13 项页面资源校验通过，公开手册已更新，配置和数据库已备份。

## 2026-11-01 退款一致性与利润拆分

- [x] RFD-05：采购执行中/结果未知时禁止所有退款入口（含强制），未采购且确认停单后允许买家和管理员退款；退款与采购、迟到交付共用事务屏障，覆盖父子单与并发。
- [x] DASH-01：展示站长利润及包含代理分成的总利润，按账本冲回处理退款，保留原总利润口径。

- [x] RFD-06：历史退款后晚到且未交付的上游卡密按 SKU 原子回库、去重与审计；已交付/重复/数量不明转人工，不通知退款买家。

- [x] RFD-07：通过管理员原订单的明确回库能力及整批摘要确认，自动补发退款后迟到的原生加密回库事件；旧商城无能力信号不发送，已披露转人工。

## 2026-11-14 转换卡真实验收：钱包转换卡退款

- [x] RFD-08：实现钱包支付转换卡的持久退款屏障、原子返款、确认恢复及准确能力提示；本地原生检查与SQLite/PostgreSQL回归见[项目内说明](refunds/wallet-converter.md)。
- [x] 买家在卡密退款预检已撤销后，可在原订单底部再次申请原路退款。支付渠道失败仍进入人工核查。
- [x] 管理员在订单详情可查看各次退款失败的时间、原因和渠道错误码。
- [x] 固定539a748的web/verify/linux全部通过，制品摘要/源码/锁文件核验及实际Linux程序的PG购买/退款/重启恢复通过，2066个网页文件逐一匹配。
- [ ] 在允许的发布方式下部署后，验证原试点的正式退款、卡密失效和预算预留释放；生产HTTP升级能力目前关闭，未绕过。

## 2026-11-14 商品列表筛选布局

- [x] 将条件筛选移到商品列表上方，以多行选项展示；桌面/手机均可直接选择，长选项可展开、搜索和收起；前台276项测试、后端工具链及两种布局三种宽度浏览验收通过，见 [验收说明](catalog-filter-rows.md)。
- [ ] 精确发布包通过持续集成后，按获准发布方式上线并验证公开资源。

- [x] 分类商品列表模板、首页按需筛选与紧凑 IP／接码目录。
- [x] 商品分类可分别设置列表与详情图片，IP 模板默认隐藏。
- [x] IP 续费套餐查询与按分类选择多列商品布局。

- [x] 城市商品按类型、线路和周期选择，续费按原服务的实时可用规格筛选。

- [x] 续费查询默认使用分类配置的服务标识，按适配器返回的可用规格购买。

# Agent Note: Library 与 Canvas 的基线优先实时状态

Status: implemented

## Problem

图书馆题页每 3 秒读取当前 Sitting 和该 Assessment 的 Attempt 历史，共享画布每 1.5 秒读取完整画板。大部分读取没有变化，而传输和宿主工作会随历史或画板规模增长。需要一套实时同步机制，但若以 local-agent 的聚合成员 Feed 为首个模板，会把快照恢复与多成员订阅语义混在一起。

## Decision

Library 与 Canvas 分别独立采用基线优先的 Remote stream，帧只携带变化元数据。Library 发送当前 Sitting 的 SHA-256 指纹以及最新 Attempt 的 id 和时间戳，因此同一毫秒内的批阅也不会漏帧。Canvas 发送绑定的 canvas id 和文件系统版本，覆盖绑定、编辑、换绑、归档和删除。只有对应版本变化时才读取完整 Sitting 或 Attempt 历史；只有画板身份或版本变化时才读取完整画板。

两个浏览器半端都使用宿主 `$stream` 监督器处理物理连接替换，并接受每次重连的新基线；监督器不存在时保留原始 iterable。流终止或正常结束会启动原有定时读取，健康 Stream 则停止定时器。包装只导入 Gateway 类型，不把第二个 Gateway 运行时或错误类带入客户端 bundle。无需修改上游宿主、增加插件间运行时依赖、引入共享事件总线或提高最低宿主版本。Canvas 通过 `Object.defineProperty` 把受监督的 `followSharedBoard` 定义为自有数据属性，激活过程不会经继承的 Remote Proxy `set` 陷阱赋值。

两个小型包装暂时保留在各自包内，先验证这两类协议。Library 使用已有的成功写入 `onChange` 通知；Canvas 在版本化写入和绑定变化后通知。等出现下一个真实消费者再提炼 source-plane 工具，不把 local-agent 的聚合模型强套到这些快照上。

## Alternatives considered

**保留全量轮询。** 否决，因为成本与真实变化无关，并随 Attempt 历史和画板规模增长。定时读取仅保留为兼容路径。

**先改造 local-agent。** 否决，因为成员各自的基线、临时输出、配置和模型目录需要另一组恢复语义。Library 与 SharedBoard 是单对象、带版本、验收直接的案例。

**使用自定义 `$on` 或新共享传输。** 否决，因为插件事件仍受上游白名单限制，而当前宿主已经支持 Remote stream。没有新增第二套 WebSocket 或会话协议。

**把 Gateway carrier error 内联进 bundle。** 否决，因为客户端纯度检查正确地禁止复制该运行时身份。物理断线由宿主监督器重试；普通流终止则回退轮询。

**通过 `Object.assign(Object.create(remote), …)` 写入 Canvas 的 follow 覆盖。** 否决，因为真实设备激活暴露了继承 Proxy 的 `set` 陷阱：陷阱返回假值会在 ES 模块中抛错，使整个 Canvas entry 停止激活，普通会话也受影响。显式定义属性既保留方法继承，也避开这条赋值路径。

## Consequences

健康 Stream 消除的是周期性业务 RPC，而不是仅缩短周期。读取和传输随真实变化发生，重连也有明确的权威基线。实现不承诺宿主重启后仍能恢复所有临时进程状态，恢复点是最新基线。

旧宿主、被动 Client 和流终止仍保留原有轮询行为，正常 Stream 与轮询不会同时运行。Attempt 历史只在真实 Attempt 变化时读取，不再每个定时周期读取。

## Testing

- Library：构建及 277 个测试通过，覆盖 Sitting／批阅／结算帧、按实体读取、正常流无定时器、失败降级和真实 `RemoteStream` 物理重连。
- Canvas：构建及 585 个测试通过，覆盖绑定／编辑／换绑帧、按版本读取、失败降级和共享板写入。真实 `apply()` 激活在 `set` 陷阱返回假值的 Remote Proxy 下覆盖普通与成员组合；共享板读、写和降级用例也经过同一种拒绝赋值的 Proxy。
- 较早的一次全工作区基线构建在无关包处超过五分钟；随后两个改动包均通过各自的 scoped Remote 生成与构建。真实浏览器多客户端延迟和生产 QPS 留待部署验收测量。

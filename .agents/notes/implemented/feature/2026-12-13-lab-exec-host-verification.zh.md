# Agent Note：Lab 官方 exec-host 验证

Status: implemented

[English](2026-12-13-lab-exec-host-verification.md) | 中文

## Problem

Lab 的 Docker provider 负责隔离实验单元及其环境指纹。官方 exec-host 提供受管 Node、ripgrep、远程文件复制、沙箱和取消，但不提供 Docker 镜像或实验指纹。替换 Docker 会丢失证据或静默改变环境；远端验证也不能为了适配原方法签名而强迫用户先创建 Docker 单元。

## Decision

`VerifyOptions.host` 显式选择官方执行主机。`LabService.verify` 默认继续走原单元路径；指定 `host` 后可以没有 Docker 单元，并记录真实 handle、平台、cwd、沙箱与 ripgrep 可用性；mission 注解包含同一证据。不虚构镜像或新的隔离指纹。

执行函数通过官方 `define` 自包含运行。材料逐文件上传到每次运行独立的目录，路径按目标平台处理。结果文件使用官方上传/下载生命周期。超时通过 `awaitStop: true` 取消；清理只删除本次材料目录，清理失败不会掩盖命令结果。含符号链接的材料明确拒绝，不静默丢失。

局部窄类型声明避免展开官方泛型图，实际行为仍由官方实现提供。`zod` 已列入 `dsh.runtimeDependencies`，打包安装时 `define` 的校验依赖可用。

## Alternatives considered

- **再写一个号称 Docker 兼容的隔离 provider。** 否决：官方主机不会创建声明镜像或环境指纹。
- **远端验证必须先创建 Docker 单元。** 否决：不需要容器语义时仍会强迫安装 Docker。
- **macOS 无 runner 时回退到非受限执行。** 否决：官方返回 `SANDBOX_UNAVAILABLE`。验收保留这一失败证据，只在隔离 fixture 目录内显式使用 `danger-full-access` 验证其余链路。

## Consequences

Docker 仍是隔离 provider。部署可以接入官方 SSH，但本波没有外部主机、凭据或 SSH bootstrap 实测。本次不升级基线、不部署、不发布。

## Testing

Lab 全部 150 项测试通过，覆盖材料复制、沙箱证据、超时清理与无 Docker 单元的远端验证。真实本机 daemon 报告受管 Node 和 ripgrep，返回材料内容、取消长命令并完成上传/下载。macOS 的受限命令被拒绝而非静默放行。官方 IM 零机器人且无外部连接；Inspector 打开；Office 在技能目录中。DevTools 有未实现域与 `file://` source map 错误，不宣称完整 Chrome 协议或 source map 兼容。

# Agent Note: 复用已经写好的笔迹路径

Status: implemented

## Problem

指针移动时手写编辑器会重算所有 SVG 路径。长答案中，新的一笔需要和旧笔迹的重复计算争用资源。

## Decision

SVG 复用已完成笔画的 React 渲染结果，当前笔画单独渲染。每条路径接收不可变笔画，追加笔画时可以复用原有路径。采样没有增加新点时，保持当前显示。

## Alternatives considered

**按笔画 ID 缓存路径。** 擦除或恢复文档可能让相同 ID 对应不同形状。以不可变对象为依据可以沿用现有的笔画替换语义。

## Consequences

编辑器沿用压力采样、SVG 矢量输出和原保存格式。组件测试验证在已有笔迹上方书写时只重算当前路径。Apple Pencil 的实机延迟仍需设备测量。

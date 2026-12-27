import { createContext } from 'react';
import type { Workflow } from './workflow';

// 仅生成可编辑的草稿。能否运行由原工作流的检查和用户确认决定。
export const PanelFlowContext = createContext<((flow: Workflow) => void) | undefined>(undefined);

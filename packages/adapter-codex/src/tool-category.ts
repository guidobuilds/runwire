import type { ToolCategory } from '@runwire/core';

const EXACT: Record<string, ToolCategory> = {
  exec: 'exec',
  exec_command: 'exec',
  write_stdin: 'exec',
  wait: 'exec',
  shell: 'exec',
  shell_command: 'exec',
  local_shell: 'exec',
  apply_patch: 'write',
  view_image: 'read',
  tool_search: 'search',
  web_search: 'web',
  update_plan: 'plan',
  request_user_input: 'plan',
  create_goal: 'plan',
  get_goal: 'plan',
  update_goal: 'plan',
  spawn_agent: 'agent',
  wait_agent: 'agent',
  send_input: 'agent',
  send_message: 'agent',
  resume_agent: 'agent',
  close_agent: 'agent',
  list_agents: 'agent',
  followup_task: 'agent',
  interrupt_agent: 'agent',
};

export function codexToolName(name: string, namespace: string | undefined): string {
  if (name.startsWith('mcp__')) return name;
  if (namespace?.startsWith('mcp__')) {
    return `mcp__${namespace.slice('mcp__'.length).replace(/__$/, '')}__${name}`;
  }
  return namespace === 'web' ? `web.${name}` : name;
}

export function codexToolCategory(toolName: string): ToolCategory {
  if (toolName.startsWith('mcp__')) return 'mcp';
  if (toolName.startsWith('web.')) return 'web';
  return EXACT[toolName] ?? 'other';
}

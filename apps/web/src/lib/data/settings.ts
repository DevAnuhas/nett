/** Profile, devices, agent access and the audit log (access.ts, platform builder). */
import 'server-only';
import { access, ai, capture, workspace } from '@nett/server';
import type { MemoryFact } from '@nett/server/contracts-ai.ts';
import type { BankSmsCapture } from '@nett/server/contracts-capture.ts';
import type { StartOverLineText } from '@nett/server/workspace.ts';
import type {
  AgentTokenView,
  AuditEntryView,
  DeviceView,
  OAuthGrantView,
  ProfileView,
} from '@nett/server/contracts.ts';
import { loadBalances } from './home';
import { getViewer } from './viewer';
import { load } from './load';
import type { Loaded } from './load';

export async function loadProfile(): Promise<Loaded<ProfileView>> {
  return load({
    name: 'settings.profile',
    real: async (ctx) => access.getProfile(ctx),
    fixture: async (scenario) => {
      const f = await import('@/dev/fixtures');
      if (scenario === 'demo') return f.demoProfile;
      return scenario === 'empty' ? f.newProfile : f.profile;
    },
  });
}

export async function loadDevices(): Promise<Loaded<DeviceView[]>> {
  return load({
    name: 'settings.devices',
    real: async (ctx) => access.listDevices(ctx),
    fixture: async (scenario) => {
      const f = await import('@/dev/fixtures');
      return scenario === 'empty' ? [] : f.devices;
    },
  });
}

export async function loadBankSmsCapture(): Promise<Loaded<BankSmsCapture>> {
  return load({
    name: 'settings.capture',
    real: capture.bankSmsCapture,
    fixture: () => ({ devices: [], lastCaptureAt: null, lastTestAt: null }),
  });
}

export async function loadAgentAccess(): Promise<
  Loaded<{ tokens: AgentTokenView[]; grants: OAuthGrantView[] }>
> {
  return load({
    name: 'settings.agents',
    real: async (ctx) => ({
      tokens: await access.listAgentTokens(ctx),
      grants: await access.listOAuthGrants(ctx),
    }),
    fixture: async (scenario) => {
      const f = await import('@/dev/fixtures');
      return scenario === 'empty'
        ? { tokens: [], grants: [] }
        : { tokens: f.agentTokens, grants: f.oauthGrants };
    },
  });
}

export async function loadAudit(limit = 50): Promise<Loaded<AuditEntryView[]>> {
  return load({
    name: 'settings.audit',
    real: async (ctx) => access.listAudit(ctx, { limit }),
    fixture: async (scenario) => {
      const f = await import('@/dev/fixtures');
      return scenario === 'empty' ? [] : f.audit;
    },
  });
}

export async function loadMemory(): Promise<Loaded<MemoryFact[]>> {
  return load({ name: 'settings.memory', real: ai.listMemory, fixture: () => [] });
}

/** Start over's Deletes lines with what each holds today ("1,204 transactions"), counts only. */
export async function loadStartOverCounts(): Promise<Loaded<StartOverLineText[]>> {
  return load({
    name: 'settings.startOver',
    real: async (ctx) => workspace.startOverCountText(await workspace.countStartOverThings(ctx)),
    fixture: async (scenario) => {
      const f = await import('@/dev/fixtures');
      return workspace.startOverCountText(scenario === 'empty' ? f.noStartOverThings : f.startOverThings);
    },
  });
}

/** Everything the Settings page shows, loaded together. Each part fails on its own. */
export async function loadSettings() {
  const [viewer, profile, places, devices, agents, audit, startOver, bankSms, memory] = await Promise.all([
    getViewer(),
    loadProfile(),
    loadBalances(),
    loadDevices(),
    loadAgentAccess(),
    loadAudit(),
    loadStartOverCounts(),
    loadBankSmsCapture(),
    loadMemory(),
  ]);
  return { viewer, profile, places, devices, agents, audit, startOver, bankSms, memory };
}

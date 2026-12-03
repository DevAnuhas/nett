/** Profile, devices, agent access and the audit log (access.ts, platform builder). */
import 'server-only';
import { access } from '@nett/server';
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

/** Everything the Settings page shows, loaded together. Each part fails on its own. */
export async function loadSettings() {
  const [viewer, profile, places, devices, agents, audit] = await Promise.all([
    getViewer(),
    loadProfile(),
    loadBalances(),
    loadDevices(),
    loadAgentAccess(),
    loadAudit(),
  ]);
  return { viewer, profile, places, devices, agents, audit };
}

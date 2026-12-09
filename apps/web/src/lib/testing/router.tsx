import type { ReactElement, ReactNode } from 'react';
import { vi } from 'vitest';
import { AppRouterContext } from 'next/dist/shared/lib/app-router-context.shared-runtime';

/**
 * An app router for a component test, every move a spy (so a test can say "did not navigate"). One
 * per test: build it inside the test.
 */
export function routerStub() {
  return {
    back: vi.fn<() => void>(),
    forward: vi.fn<() => void>(),
    refresh: vi.fn<() => void>(),
    hmrRefresh: vi.fn<() => void>(),
    push: vi.fn<() => void>(),
    replace: vi.fn<() => void>(),
    prefetch: vi.fn<() => void>(),
    bfcacheId: 'sample-cache',
  };
}

/** `ui` inside the app router `router`, for components that navigate or refresh. */
export function withRouter(router: ReturnType<typeof routerStub>, ui: ReactNode): ReactElement {
  return <AppRouterContext.Provider value={router}>{ui}</AppRouterContext.Provider>;
}

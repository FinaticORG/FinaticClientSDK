/**
 * Start a session with the one-time token your backend minted, open Connect,
 * then read the linked accounts.
 *
 * The token comes from your server (`finatic.getToken()` in @finatic/server-node,
 * valid for 90 seconds). Never put a company API key in browser code.
 *
 *   FINATIC_ONE_TIME_TOKEN=<token> npx tsx examples/quickstart.ts   (browser or a DOM-like runtime)
 */
import { FinaticConnect, FinaticError, pageMeta } from '@finatic/client';

export async function run(oneTimeToken: string): Promise<void> {
  const finatic = await FinaticConnect.init(oneTimeToken, undefined, {
    apiEnvironment: 'sandbox', // or 'live'
    maxRetries: 3, // 0 disables retries
  });
  console.log(`environment: ${finatic.environment()}`);

  await finatic.openPortal({
    mode: 'dark',
    onSuccess: (userId) => {
      // The session is ready. The user has not necessarily granted an account yet.
      console.log('Portal user linked:', userId);
    },
    onEvent: async (eventName, payload) => {
      if (eventName !== 'account.grant.created') return;
      console.log('Grant created', payload);
      try {
        // A call resolves to the data itself and throws FinaticError on failure.
        const accounts = await finatic.accounts.list();
        console.log('accounts', accounts);

        const [first] = accounts;
        if (first) {
          const positions = await finatic.positions.list({ accountId: first.accountId });
          console.log('positions', positions, 'page', pageMeta(positions));
        }
      } catch (error) {
        if (error instanceof FinaticError) {
          console.error(error.status, error.code, error.field, error.traceId);
        }
        throw error;
      } finally {
        finatic.closePortal();
      }
    },
  });
}

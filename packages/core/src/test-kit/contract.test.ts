import type { HarnessAdapter } from '../contract/adapter';
import { adapterContract } from './contract';
import { createFakeAdapter } from './fake-adapter';

adapterContract({
  adapter: createFakeAdapter(),
  malformedSessionId: 'fake:diagnosed',
});

const fake = createFakeAdapter();

const withReceipts: HarnessAdapter = {
  ...fake,
  async *discover(ctx, known) {
    for await (const bundle of fake.discover(ctx, known)) {
      yield {
        ...bundle,
        dispatchReceipts: [
          {
            source: 'orca',
            dispatchId: 'dispatch_1',
            callId: 'call-1',
            calledAt: '2026-01-01T00:00:00.000Z',
            returnedAt: '2026-01-01T00:00:01.000Z',
          },
        ],
      };
    }
  },
};

adapterContract({ adapter: withReceipts, malformedSessionId: 'fake:diagnosed' });

import { MockAgent, setGlobalDispatcher } from 'undici';

// Force PAYPAL_DISPATCH_ENABLED=false regardless of .env file
process.env.PAYPAL_DISPATCH_ENABLED = 'false';

// Install global undici MockAgent with disableNetConnect() so any real HTTP call fails loudly
const globalMockAgent = new MockAgent();
globalMockAgent.disableNetConnect();
setGlobalDispatcher(globalMockAgent);

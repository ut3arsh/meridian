import { PAYPAL_BASE_URL, PAYPAL_CLIENT_ID, PAYPAL_CLIENT_SECRET, fetchOAuthToken, redactSecrets, validateCredentials } from './common.js';

async function main() {
  console.log('===============================================================');
  console.log('STEP 1: OAuth Token Fetch');
  console.log('===============================================================');

  validateCredentials();

  const endpoint = `${PAYPAL_BASE_URL}/v1/oauth2/token`;
  const requestInfo = {
    method: 'POST',
    endpoint,
    headers: {
      'Authorization': 'Basic ' + Buffer.from(`${PAYPAL_CLIENT_ID}:[REDACTED_CLIENT_SECRET]`).toString('base64'),
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: 'grant_type=client_credentials',
  };

  console.log('\n--- REQUEST ---');
  console.log(JSON.stringify(requestInfo, null, 2));

  try {
    const { raw, token } = await fetchOAuthToken();
    const redactedResponse = redactSecrets(raw);

    console.log('\n--- RAW RESPONSE (SECRETS REDACTED) ---');
    console.log(JSON.stringify(redactedResponse, null, 2));

    const isPass = !!token && raw.token_type === 'Bearer' && raw.expires_in > 0;
    console.log('\n--- RESULT ---');
    console.log(`Status: ${isPass ? 'PASS' : 'FAIL'}`);
    console.log('Blocker: None');

    return {
      step: 1,
      request: requestInfo,
      rawResponse: redactedResponse,
      pass: isPass,
      blocker: null,
    };
  } catch (err: any) {
    console.error('\n--- ERROR ---');
    console.error(err.message);
    console.log('\n--- RESULT ---');
    console.log('Status: FAIL');
    console.log(`Blocker: ${err.message}`);
    process.exit(1);
  }
}

main();

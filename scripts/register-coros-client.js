// Registers ESL's client with COROS, once, and puts its id in functions/.env
// as COROS_CLIENT_ID. Run by the owner (docs/coros.md):
//
//   node scripts/register-coros-client.js
//
// COROS gives public clients no secret. Every stored link renews with the
// client it was made with, so a second registration only affects new links;
// the script refuses to replace an id that is already there.
'use strict';
const fs = require('fs'), path = require('path');
const ENV = path.join(__dirname, '..', 'functions', '.env');
const REDIRECT = 'https://us-central1-es-form-labs.cloudfunctions.net/corosCallback';

(async function () {
  const env = fs.existsSync(ENV) ? fs.readFileSync(ENV, 'utf8') : '';
  if (/^\s*COROS_CLIENT_ID\s*=/m.test(env)) throw new Error('functions/.env already has COROS_CLIENT_ID; nothing registered.');
  const r = await fetch('https://mcpus.coros.com/connect/register', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(20000),
    body: JSON.stringify({
      client_name: 'Endurance Science Labs', redirect_uris: [REDIRECT],
      grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'],
      token_endpoint_auth_method: 'none', scope: 'openid mcp.tools offline_access',
    }),
  });
  const body = await r.json().catch(() => ({}));
  if (r.status !== 201 || !/^[\w-]+$/.test(body.client_id || '')) throw new Error('COROS refused the registration: HTTP ' + r.status + ' ' + (body.error || ''));
  if (!(body.redirect_uris || []).includes(REDIRECT)) throw new Error('COROS did not accept the callback address; nothing saved.');
  fs.appendFileSync(ENV, (env && !env.endsWith('\n') ? '\n' : '') + 'COROS_CLIENT_ID=' + body.client_id + '\n', { mode: 0o600 });
  console.log('Registered. COROS_CLIENT_ID is in functions/.env.');
})().catch((e) => { console.error(e.message); process.exit(1); });

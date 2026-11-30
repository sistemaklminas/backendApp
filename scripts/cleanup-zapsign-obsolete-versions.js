require('dotenv/config');
const fs = require('fs');
const path = require('path');
const axios = require('axios');
const admin = require('firebase-admin');

const contractIdArg = process.argv.find((value) => value.startsWith('--contract-id='))?.split('=')[1] || null;
const tokenArg = process.argv.find((value) => value.startsWith('--token='))?.split('=')[1] || null;
const apply = process.argv.includes('--apply');
const env = String(process.env.ZAPSIGN_ENV || 'production').toLowerCase();
const apiToken = env === 'sandbox'
  ? process.env.ZAPSIGN_API_TOKEN_SANDBOX
  : process.env.ZAPSIGN_API_TOKEN_PRODUCTION || process.env.ZAPSIGN_API_TOKEN;
const baseUrl = process.env.ZAPSIGN_API_BASE_URL ||
  (env === 'sandbox'
    ? 'https://sandbox.api.zapsign.com.br/api/v1'
    : 'https://api.zapsign.com.br/api/v1');

if (!apiToken) throw new Error('Token da ZapSign não configurado.');

if (!admin.apps.length) {
  const jsonPath = path.resolve(__dirname, '../firebase-service-account.json');
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON || process.env.GOOGLE_CREDENTIALS;
  const serviceAccount = raw
    ? JSON.parse(raw)
    : JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
  admin.initializeApp({ credential: admin.credential.cert(serviceAccount) });
}

const db = admin.firestore();
const headers = { Authorization: `Bearer ${apiToken}` };

async function removeToken(token, entityId) {
  if (!apply) {
    console.log(`[dry-run] contrato ${entityId}: removeria ${token}`);
    return;
  }
  await axios.delete(`${baseUrl}/docs/${token}/`, { headers });
  console.log(`[ok] contrato ${entityId}: removido ${token}`);
}

async function main() {
  if (tokenArg) {
    await removeToken(tokenArg, contractIdArg || 'manual');
    return;
  }

  const refs = contractIdArg
    ? [db.collection('contracts').doc(contractIdArg)]
    : (await db.collection('contracts').get()).docs.map((snapshot) => snapshot.ref);
  let count = 0;

  for (const ref of refs) {
    const snapshot = await ref.get();
    if (!snapshot.exists) {
      console.warn(`[skip] contrato inexistente: ${ref.id}`);
      continue;
    }
    const data = snapshot.data() || {};
    const tokens = Array.isArray(data.invalidatedProviderTokens)
      ? data.invalidatedProviderTokens.filter(Boolean)
      : [];
    for (const token of tokens) {
      try {
        await removeToken(token, ref.id);
        count += 1;
      } catch (error) {
        console.error(`[erro] contrato ${ref.id}, token ${token}:`, error.response?.data || error.message);
      }
    }
  }

  console.log(`${count} versão(ões) obsoleta(s) processada(s)${apply ? '' : ' em modo simulação'}.`);
}

main().catch((error) => {
  console.error(error.response?.data || error.message);
  process.exitCode = 1;
});

// Em: src/lib/firebaseAdmin.ts

import * as admin from 'firebase-admin';
import fs from 'fs';
import path from 'path';

const readServiceAccount = () => {
    const raw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON || process.env.GOOGLE_CREDENTIALS;
    if (raw) return JSON.parse(raw);

    const filePath = path.resolve(__dirname, '../../firebase-service-account.json');
    if (fs.existsSync(filePath)) {
        return JSON.parse(fs.readFileSync(filePath, 'utf8'));
    }

    return null;
};

if (!admin.apps.length) {
    const serviceAccount = readServiceAccount();
    admin.initializeApp(
        serviceAccount
            ? { credential: admin.credential.cert(serviceAccount) }
            : undefined,
    );
}

// Exporta a instância do banco de dados para ser usada em outros arquivos
const db = admin.firestore();

export { admin, db };

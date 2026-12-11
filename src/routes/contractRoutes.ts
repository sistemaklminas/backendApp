// Em: src/routes/contractRoutes.ts
import { Router } from 'express';
import {
  getAddendumSignedFile,
  getContractSignedFile,
  getZapSignIntegrationStatus,
  sendAddendumForSignature,
  sendContractForSignature,
  rebindContractTemplate,
  zapSignWebhookHandler,
} from '../controllers/contractController';
import { requireAuth, requireRole } from '../middlewares/authMiddleware';

const router = Router();
// Rota para iniciar o processo de assinatura
// Protegida pelo middleware de autenticação do Firebase
router.post('/send-signature-request', requireAuth, sendContractForSignature);
router.post('/send-addendum-signature-request', requireAuth, sendAddendumForSignature);
router.post('/rebind-template', requireAuth, requireRole(['root', 'admin']), rebindContractTemplate);
router.get('/signed-contract/:contractId', requireAuth, getContractSignedFile);
router.get('/signed-addendum/:addendumId', requireAuth, getAddendumSignedFile);
router.get('/zapsign/status', requireAuth, getZapSignIntegrationStatus);

// Rota pública para o webhook do ZapSign
router.post('/webhook', zapSignWebhookHandler);

export default router;

/* eslint-disable @typescript-eslint/no-explicit-any */
// Em: src/controllers/contractController.tsx

import { Request, Response } from 'express';
import axios from 'axios';
import crypto from 'crypto';
import type { DocumentReference } from 'firebase-admin/firestore';
// --- MUDANÇA NA IMPORTAÇÃO ---
import { renderToStream } from '@react-pdf/renderer';
import { ContractPDFDocument } from '../lib/pdf/ContractPDFDocument';
import { AddendumPDFDocument } from '../lib/pdf/AddendumPDFDocument';
import { getContractSessionData, getAddendumSessionData } from '../lib/firestoreApi';
import { admin, db } from '../lib/firebaseAdmin';
import {
  Contract,
  ContractAddendum,
  ContractSessionData,
  AddendumSessionData,
  ContractSignatureScenario,
  ContractSignerRole,
  ContractSignerState,
} from '../types';

const ZAPSIGN_ENV = String(
  process.env.ZAPSIGN_ENV || process.env.ZAPSIGN_MODE || 'production'
).toLowerCase();
const ZAPSIGN_BASE_URL =
  process.env.ZAPSIGN_API_BASE_URL ||
  (ZAPSIGN_ENV === 'sandbox'
    ? 'https://sandbox.api.zapsign.com.br/api/v1'
    : 'https://api.zapsign.com.br/api/v1');
const ZAPSIGN_API_TOKEN = ZAPSIGN_ENV === 'sandbox'
  ? process.env.ZAPSIGN_API_TOKEN_SANDBOX
  : process.env.ZAPSIGN_API_TOKEN_PRODUCTION ||
    process.env.ZAPSIGN_API_TOKEN ||
    process.env.VITE_ZAPSIGN_API_TOKEN;

const normalizePhone = (value: string | undefined | null) =>
  String(value || '').replace(/\D/g, '');

const ZAPSIGN_PARENT_SIGNATURE_ANCHOR =
  process.env.ZAPSIGN_PARENT_SIGNATURE_ANCHOR || '<<signer_parent>>';
const ZAPSIGN_SCHOOL_SIGNATURE_ANCHOR =
  process.env.ZAPSIGN_SCHOOL_SIGNATURE_ANCHOR || '<<signer_school>>';
const ZAPSIGN_SCHOOL_SIGNER_NAME =
  process.env.ZAPSIGN_SCHOOL_SIGNER_NAME || 'KL Minas Esportes LTDA';
const ZAPSIGN_SCHOOL_SIGNER_EMAIL =
  process.env.ZAPSIGN_SCHOOL_SIGNER_EMAIL || '';
const ZAPSIGN_SCHOOL_SIGNER_PHONE = normalizePhone(
  process.env.ZAPSIGN_SCHOOL_SIGNER_PHONE || '',
);
const ZAPSIGN_DEBUG_LOG_FULL_TOKEN =
  String(process.env.ZAPSIGN_DEBUG_LOG_FULL_TOKEN || 'false').toLowerCase() ===
  'true';
const ZAPSIGN_WEBHOOK_SECRET = process.env.ZAPSIGN_WEBHOOK_SECRET || '';
const ZAPSIGN_WEBHOOK_SECRET_HEADER =
  process.env.ZAPSIGN_WEBHOOK_SECRET_HEADER || 'x-zapsign-webhook-secret';
const FIREBASE_STORAGE_BUCKET =
  process.env.FIREBASE_STORAGE_BUCKET || process.env.STORAGE_BUCKET || '';

console.log(
  `[ZapSign] configuração carregada env=${ZAPSIGN_ENV} base=${ZAPSIGN_BASE_URL} ` +
  `apiToken=${ZAPSIGN_API_TOKEN ? 'configurado' : 'ausente'} ` +
  `webhookSecret=${ZAPSIGN_WEBHOOK_SECRET ? 'configurado' : 'ausente'} ` +
  `schoolSignerEmail=${ZAPSIGN_SCHOOL_SIGNER_EMAIL ? 'configurado' : 'ausente'}`,
);

const getZapSignHeaders = () => {
  if (!ZAPSIGN_API_TOKEN) {
    throw new Error('ZAPSIGN_API_TOKEN não configurado no backend.');
  }
  return {
    Authorization: `Bearer ${ZAPSIGN_API_TOKEN}`,
  };
};

const getSafeTokenForLog = () => {
  if (!ZAPSIGN_API_TOKEN) return 'TOKEN_AUSENTE';
  if (ZAPSIGN_DEBUG_LOG_FULL_TOKEN) return ZAPSIGN_API_TOKEN;
  if (ZAPSIGN_API_TOKEN.length <= 12) return ZAPSIGN_API_TOKEN;
  return `${ZAPSIGN_API_TOKEN.slice(0, 6)}...${ZAPSIGN_API_TOKEN.slice(-4)}`;
};

const logZapSignRuntime = (scope: 'contract' | 'addendum', id: string) => {
  console.log(
    `[ZapSign][${scope}:${id}] env=${ZAPSIGN_ENV} base=${ZAPSIGN_BASE_URL} token=${getSafeTokenForLog()} mode=${
      'manual_school_signature'
    }`,
  );
  console.log(
    `[ZapSign][${scope}:${id}] conferir token em: ZapSign > Configurações > Integrações > API ZapSign (mesmo ambiente: sandbox/producao).`,
  );
};

export const getZapSignIntegrationStatus = async (req: Request, res: Response) => {
  if (!(req.user?.roles || []).some((role) => canManageContractsByRole(role))) {
    return res.status(403).json({ error: 'Sem permissão para consultar a integração.' });
  }

  return res.status(200).json({
    environment: ZAPSIGN_ENV,
    baseUrl: ZAPSIGN_BASE_URL,
    apiTokenConfigured: Boolean(ZAPSIGN_API_TOKEN),
    webhookSecretConfigured: Boolean(ZAPSIGN_WEBHOOK_SECRET),
    schoolSignerEmailConfigured: Boolean(ZAPSIGN_SCHOOL_SIGNER_EMAIL),
    firebaseStorageConfigured: Boolean(FIREBASE_STORAGE_BUCKET),
    checkedAt: new Date().toISOString(),
  });
};

const getResponsiblePhoneDigits = (responsible: any): string => {
  const candidates: Array<string | undefined | null> = [
    responsible?.phone,
    responsible?.phonePrimary,
    responsible?.phoneSecondary,
    responsible?.phoneTertiary,
    responsible?.phones?.primary,
  ];

  for (const candidate of candidates) {
    const normalized = normalizePhone(candidate);
    if (normalized) return normalized;
  }

  const objectCandidates = [
    responsible?.phonePrimary,
    responsible?.phoneSecondary,
    responsible?.phoneTertiary,
  ];
  for (const candidate of objectCandidates) {
    if (candidate && typeof candidate === 'object') {
      const ddd = String(candidate.ddd || '').replace(/\D/g, '');
      const number = String(candidate.number || '').replace(/\D/g, '');
      if (ddd || number) return `${ddd}${number}`;
    }
  }

  return '';
};

const getUserProfileByUid = async (uid: string) => {
  const docSnap = await db.collection('userProfiles').doc(uid).get();
  return docSnap.exists ? docSnap.data() as { role?: string; roles?: string[]; document?: string } : null;
};

const canManageContractsByRole = (role?: string) =>
  role === 'root' || role === 'admin' || role === 'editor' || role === 'coordinator';

const canUserAccessResponsible = async (uid: string, financialResponsibleId: string): Promise<boolean> => {
  const profile = await getUserProfileByUid(uid);
  if (!profile) return false;
  if ((profile.roles || []).some((role) => canManageContractsByRole(role))) return true;

  if (!(profile.roles || []).includes('user') && !(profile.roles || []).includes('parent') && !(profile.roles || []).includes('financialResponsible')) return false;
  const responsibleSnap = await db.collection('financialResponsibles').doc(financialResponsibleId).get();
  if (!responsibleSnap.exists) return false;
  const responsible = responsibleSnap.data() as { document?: string; authUid?: string };
  const userDocument = String(profile.document || '').replace(/\D/g, '');
  const responsibleDocument = String(responsible.document || '').replace(/\D/g, '');
  return responsible.authUid === uid || Boolean(userDocument && responsibleDocument && userDocument === responsibleDocument);
};

const getSignedFileUrlFromZapSign = async (docToken: string): Promise<string | null> => {
  const response = await axios.get(
    `${ZAPSIGN_BASE_URL}/docs/${docToken}/`,
    { headers: getZapSignHeaders() }
  );
  return response.data?.signed_file || null;
};

const removeObsoleteProviderDocument = async (docToken: string) => {
  try {
    await axios.delete(`${ZAPSIGN_BASE_URL}/docs/${docToken}/`, {
      headers: getZapSignHeaders(),
    });
    console.log(`[ZapSign] versão obsoleta removida da interface: ${docToken}`);
    return true;
  } catch (error: any) {
    console.error(
      `[ZapSign] não foi possível remover versão obsoleta ${docToken}:`,
      error.response?.data || error.message,
    );
    return false;
  }
};

const extractSignerUrl = (
  docPayload: any,
  targetEmail?: string | null,
): string | null => {
  const signers = Array.isArray(docPayload?.signers) ? docPayload.signers : [];
  if (signers.length === 0) return null;

  const email = String(targetEmail || '').trim().toLowerCase();
  if (email) {
    const exact = signers.find(
      (s: any) => String(s?.email || '').trim().toLowerCase() === email,
    );
    if (exact?.sign_url) return String(exact.sign_url);
  }

  const firstWithUrl = signers.find((s: any) => Boolean(s?.sign_url));
  return firstWithUrl?.sign_url ? String(firstWithUrl.sign_url) : null;
};

const extractSigner = (docPayload: any, targetEmail?: string | null) => {
  const signers = Array.isArray(docPayload?.signers) ? docPayload.signers : [];
  const email = String(targetEmail || '').trim().toLowerCase();
  return (
    signers.find(
      (s: any) => email && String(s?.email || '').trim().toLowerCase() === email,
    ) || null
  );
};

const parseSignatureScenario = (value: unknown): ContractSignatureScenario => {
  if (value === 'school_only_after_parent_signed') {
    return 'school_only_after_parent_signed';
  }
  return 'both_sign';
};

const providerSignerRole = (signer: any): ContractSignerRole => {
  const externalId = String(signer?.external_id || '').toLowerCase();
  if (externalId.includes('school')) return 'school';
  return 'parent';
};

const mapProviderSigners = (docPayload: any): ContractSignerState[] => {
  const signers = Array.isArray(docPayload?.signers) ? docPayload.signers : [];
  return signers.map((signer: any) => ({
    role: providerSignerRole(signer),
    providerToken: signer?.token || null,
    name: String(signer?.name || ''),
    email: signer?.email || null,
    status: ['new', 'viewed', 'signed', 'refused'].includes(signer?.status)
      ? signer.status
      : 'unknown',
    signedAt: signer?.signed_at ? new Date(signer.signed_at) : null,
    lastViewedAt: signer?.last_view_at ? new Date(signer.last_view_at) : null,
  }));
};

const providerEventDate = (payload: any): Date => {
  const candidates = [
    payload?.last_update_at,
    payload?.signer_who_signed?.signed_at,
    payload?.created_at,
  ];
  const candidate = candidates.find((value) => value);
  const parsed = candidate ? new Date(candidate) : new Date();
  return Number.isNaN(parsed.getTime()) ? new Date() : parsed;
};

const getProviderSignerUrl = (docPayload: any, role: ContractSignerRole) => {
  const targetEmail = role === 'school' ? ZAPSIGN_SCHOOL_SIGNER_EMAIL : null;
  const signer = targetEmail ? extractSigner(docPayload, targetEmail) : null;
  return signer?.sign_url ? String(signer.sign_url) : null;
};

const buildProviderSignerStates = (docPayload: any): ContractSignerState[] =>
  mapProviderSigners(docPayload);

const buildSignerPayload = (
  responsible: any,
  signerPhone: string,
  contractId: string,
  scenario: ContractSignatureScenario,
  redirectAfterSign: string,
) => {
  if (!ZAPSIGN_SCHOOL_SIGNER_EMAIL) {
    throw new Error(
      'ZAPSIGN_SCHOOL_SIGNER_EMAIL não configurado. Cadastre o e-mail do usuário da escola na ZapSign.',
    );
  }

  const signers: any[] = [];

  if (scenario === 'both_sign') {
    signers.push({
      name: responsible.name,
      email: responsible.email || '',
      phone_country: '55',
      phone_number: signerPhone,
      auth_mode: 'assinaturaTela',
      external_id: `parent:${contractId}`,
      signature_placement: ZAPSIGN_PARENT_SIGNATURE_ANCHOR,
      redirect_link: redirectAfterSign,
      send_automatic_email: false,
      send_automatic_whatsapp: false,
    });
  }

  signers.push({
    name: ZAPSIGN_SCHOOL_SIGNER_NAME,
    email: ZAPSIGN_SCHOOL_SIGNER_EMAIL,
    phone_country: '55',
    phone_number: ZAPSIGN_SCHOOL_SIGNER_PHONE,
    auth_mode: 'assinaturaTela',
    external_id: `school:${contractId}`,
    signature_placement: ZAPSIGN_SCHOOL_SIGNATURE_ANCHOR,
    redirect_link: redirectAfterSign,
    send_automatic_email: false,
    send_automatic_whatsapp: false,
  });

  return {
    signers,
    signature_order_active: false,
  };
};

const providerExternalId = (entityType: 'contract' | 'addendum', entityId: string, version?: number) =>
  `${entityType}:${entityId}:v${version || 1}`;

// --- FUNÇÃO HELPER ATUALIZADA ---
// Agora usa renderToStream e o tipo correto para contractData
const generatePdfAsBase64 = async (
  contractData: ContractSessionData,
): Promise<string> => {
  const templateSnap = await db.collection('contractTemplates').doc(String(contractData.year)).get();
  const constantsSnap = await db.collection('systemConstants').doc('main').get();
  const constants = constantsSnap.exists ? constantsSnap.data() : undefined;
  const templateData = contractData.templateSnapshot?.architecture === 'blocks' ? contractData.templateSnapshot : (templateSnap.exists ? templateSnap.data() : undefined);
  const template = templateData?.status === 'published' ? templateData : undefined;
  // renderToStream é a forma correta de gerar o PDF no backend
  const stream = await renderToStream(
    <ContractPDFDocument data={contractData} template={template} constants={constants} />,
  );

  // 2. Consuma o stream. O tipo 'any' aqui é aceitável porque
  //    o stream retornado não tem um tipo Node.js padrão.
  const chunks: any[] = [];
  for await (const chunk of stream) {
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('base64');
};

const generateAddendumPdfAsBase64 = async (
  addendumData: AddendumSessionData,
): Promise<string> => {
  const templateSnap = await db.collection('contractTemplates').doc(`${addendumData.year}-addendum`).get();
  const templateData = addendumData.templateSnapshot?.architecture === 'blocks' ? addendumData.templateSnapshot : (templateSnap.exists ? templateSnap.data() : undefined);
  const template = templateData?.status === 'published' ? templateData : undefined;
  const stream = await renderToStream(
    <AddendumPDFDocument data={addendumData} template={template} />,
  );

  const chunks: any[] = [];
  for await (const chunk of stream) {
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('base64');
};

const archiveSignedFile = async (
  signedFileUrl: string | null | undefined,
  entityType: 'contract' | 'addendum',
  entityId: string,
  providerToken: string,
) => {
  if (!signedFileUrl || !FIREBASE_STORAGE_BUCKET) {
    if (!FIREBASE_STORAGE_BUCKET) {
      console.warn(
        '[ZapSign][archive] FIREBASE_STORAGE_BUCKET ausente; o sistema usará a URL temporária do provedor.',
      );
    }
    return null;
  }

  const response = await axios.get<ArrayBuffer>(signedFileUrl, {
    responseType: 'arraybuffer',
    timeout: 30_000,
  });
  const buffer = Buffer.from(response.data);
  const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
  const storagePath = `contracts/${entityType}/${entityId}/signed-${providerToken}.pdf`;
  const file = admin.storage().bucket(FIREBASE_STORAGE_BUCKET).file(storagePath);
  await file.save(buffer, {
    resumable: false,
    metadata: {
      contentType: 'application/pdf',
      metadata: {
        provider: 'ZapSign',
        providerToken,
        entityType,
        entityId,
        sha256,
      },
    },
  });

  return {
    storagePath,
    sha256,
    size: buffer.length,
  };
};

const getArchivedSignedFileUrl = async (storagePath: string) => {
  if (!FIREBASE_STORAGE_BUCKET) return null;
  const [url] = await admin
    .storage()
    .bucket(FIREBASE_STORAGE_BUCKET)
    .file(storagePath)
    .getSignedUrl({
      action: 'read',
      expires: Date.now() + 5 * 60 * 1000,
    });
  return url;
};

const resolveSignedFileUrl = async (
  record: Contract | ContractAddendum,
  ref: DocumentReference,
  entityType: 'contract' | 'addendum',
  entityId: string,
) => {
  if (record.signedFilePath) {
    try {
      const archivedUrl = await getArchivedSignedFileUrl(record.signedFilePath);
      if (archivedUrl) return archivedUrl;
    } catch (error: any) {
      console.error('[ZapSign][archive] arquivo próprio indisponível:', error.message);
    }
  }

  if (!record.zapSignToken) return null;
  const providerUrl = await getSignedFileUrlFromZapSign(record.zapSignToken);
  if (!providerUrl) return null;

  try {
    const archive = await archiveSignedFile(
      providerUrl,
      entityType,
      entityId,
      record.zapSignToken,
    );
    if (archive) {
      await ref.update({
        signedFileUrl: providerUrl,
        signedFileUrlFetchedAt: new Date(),
        signedFilePath: archive.storagePath,
        signedFileSha256: archive.sha256,
        signedFileSize: archive.size,
      });
      return getArchivedSignedFileUrl(archive.storagePath);
    }
  } catch (error: any) {
    console.error('[ZapSign][archive] falha ao guardar PDF sob demanda:', error.message);
  }

  await ref.update({
    signedFileUrl: providerUrl,
    signedFileUrlFetchedAt: new Date(),
  });
  return providerUrl;
};

const canSendSignatureRequest = async (
  req: Request,
  financialResponsibleId: string,
  initiator: unknown,
) => {
  const requesterUid = req.user?.uid;
  if (!requesterUid) return false;
  const profile = await getUserProfileByUid(requesterUid);
  if (!profile) return false;
  if (initiator === 'ADMIN') return (profile.roles || []).some((role) => canManageContractsByRole(role));
  if (initiator === 'PARENT' && (profile.roles || []).some((role) => ['user', 'parent', 'financialResponsible'].includes(role))) {
    return canUserAccessResponsible(requesterUid, financialResponsibleId);
  }
  return false;
};

const claimProviderCreation = async (
  ref: DocumentReference,
  expectedStatus: 'pending',
) => {
  return db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(ref);
    if (!snapshot.exists) return false;
    const data = snapshot.data() as any;
    if (data.status !== expectedStatus) return false;
    const lockValue = data.signatureCreationInProgressAt;
    const lockDate = lockValue?.toDate
      ? lockValue.toDate()
      : lockValue
        ? new Date(lockValue)
        : null;
    if (lockDate && Date.now() - lockDate.getTime() < 5 * 60 * 1000) {
      return false;
    }
    transaction.update(ref, { signatureCreationInProgressAt: new Date() });
    return true;
  });
};

const signerUrlForInitiator = (docPayload: any, initiator: 'ADMIN' | 'PARENT') => {
  if (initiator === 'ADMIN') {
    return extractSignerUrl(docPayload, ZAPSIGN_SCHOOL_SIGNER_EMAIL);
  }
  const signers = Array.isArray(docPayload?.signers) ? docPayload.signers : [];
  const parent = signers.find((signer: any) =>
    String(signer?.external_id || '').toLowerCase().startsWith('parent:'),
  );
  return parent?.sign_url ? String(parent.sign_url) : null;
};

export const rebindContractTemplate = async (req: Request, res: Response) => {
  const { entityType, entityId } = req.body as { entityType?: 'contract' | 'addendum'; entityId?: string };
  if (!entityType || !entityId) return res.status(400).json({ error: 'Documento não informado.' });
  const collection = entityType === 'contract' ? 'contracts' : 'contractAddendums';
  const ref = db.collection(collection).doc(entityId);
  const snap = await ref.get();
  if (!snap.exists) return res.status(404).json({ error: 'Documento não encontrado.' });
  const data = snap.data() as any;
  if (data.status === 'signed') return res.status(409).json({ error: 'Documentos assinados são imutáveis.' });
  const templateRef = db.collection('contractTemplates').doc(`${data.year}-${entityType === 'contract' ? 'contract' : 'addendum'}`);
  const templateSnap = await templateRef.get();
  const template = templateSnap.exists ? templateSnap.data() : null;
  if (!template || template.status !== 'published' || !template.blocks?.length) return res.status(409).json({ error: 'Não existe modelo publicado com blocos para este ano.' });
  const templateSnapshot = { kind: entityType, year: data.year, version: Number(template.version || 0), architecture: 'blocks', blocks: template.blocks };
  await ref.update({ templateSnapshot, templateReboundAt: admin.firestore.FieldValue.serverTimestamp(), templateReboundBy: req.user?.uid || null });
  return res.json({ success: true, templateSnapshot });
};

export const sendContractForSignature = async (req: Request, res: Response) => {
  // O erro sobre 'req.user' é resolvido se não usarmos a variável.
  // Se precisássemos dela, faríamos: if (!req.user) { return res.status(401).json(...) }
  // const userId = req.user.uid; // <<< REMOVIDO, pois não era usado.

  const { contractId, initiator } = req.body;
  const scenario = parseSignatureScenario(req.body?.scenario);

  if (!contractId || !['ADMIN', 'PARENT'].includes(initiator)) {
    return res
      .status(400)
      .json({ error: 'contractId e initiator são obrigatórios.' });
  }

  let creationLockRef: DocumentReference | null = null;
  try {
    logZapSignRuntime('contract', contractId);
    // --- PASSO 1: BUSCAR O CONTRATO E SEU STATUS ATUAL ---
    const contractRef = db.collection('contracts').doc(contractId);
    const contractDoc = await contractRef.get();
    if (!contractDoc.exists) {
      return res.status(404).json({ error: 'Contrato não encontrado.' });
    }
    const contract = contractDoc.data() as Contract; // 'Contract' tem o status e o zapSignToken

    if (!(await canSendSignatureRequest(req, contract.financialResponsibleId, initiator))) {
      return res.status(403).json({ error: 'Você não tem permissão para operar este contrato.' });
    }

    // Se o contrato já está assinado, não há nada a fazer.
    if (contract.status === 'signed') {
      return res
        .status(400)
        .json({ error: 'Este contrato já foi finalizado.' });
    }

    if (['declined', 'expired', 'deleted'].includes(contract.status)) {
      return res.status(409).json({
        error: 'Este contrato possui um estado final no provedor. Gere uma nova versão antes de reenviar.',
      });
    }

    // --- PASSO 2: A LÓGICA DE DIFERENCIAÇÃO ---

    // CASO A: O contrato nunca foi enviado ao ZapSign ('pending')
    if (contract.status === 'pending') {
      if (!(await claimProviderCreation(contractRef, 'pending'))) {
        return res.status(409).json({
          error: 'A criação deste documento já está em andamento. Aguarde alguns segundos e tente novamente.',
        });
      }
      creationLockRef = contractRef;
      console.log(
        `Iniciando novo documento no ZapSign para o contrato ${contractId}...`,
      );

      for (const obsoleteToken of contract.invalidatedProviderTokens || []) {
        await removeObsoleteProviderDocument(obsoleteToken);
      }

      const contractData = await getContractSessionData(contractId);
      const base64Pdf = await generatePdfAsBase64(contractData);
      const contractTemplateSnap = await db.collection('contractTemplates').doc(String(contractData.year)).get();
      const contractTemplate = contractTemplateSnap.exists && contractTemplateSnap.data()?.status === 'published' ? contractTemplateSnap.data() : null;
      await contractRef.update({ templateSnapshot: { kind: 'contract', year: contractData.year, version: Number(contractTemplate?.version || 0), architecture: contractTemplate?.blocks?.length ? 'blocks' : 'fallback', ...(contractTemplate?.blocks?.length ? { blocks: contractTemplate.blocks } : {}) } });
      const signerPhone = getResponsiblePhoneDigits(
        contractData.financialResponsible,
      );
      if (!signerPhone) {
        throw new Error(
          'Responsável financeiro sem telefone válido para envio à ZapSign.',
        );
      }

      const signerConfig = buildSignerPayload(
        contractData.financialResponsible,
        signerPhone,
        contractId,
        scenario,
        `${process.env.FRONTEND_URL}/contratos/${contractId}?signature=completed`,
      );

      const zapSignPayload = {
        external_id: providerExternalId('contract', contractId, contract.signatureVersion),
        name: `Contrato KL Minas - ${contractData.financialResponsible.name}`,
        base64_pdf: base64Pdf, // <<< CORRIGIDO: Adicionando o PDF ao payload
        signers: signerConfig.signers,
        signature_order_active: signerConfig.signature_order_active,
        metadata: [
          { key: 'kl_entity_type', value: 'contract' },
          { key: 'kl_entity_id', value: contractId },
          { key: 'kl_signature_scenario', value: scenario },
        ],
      };

      const response = await axios.post(
        `${ZAPSIGN_BASE_URL}/docs/`,
        zapSignPayload,
        {
          headers: getZapSignHeaders(),
        },
      );
      const zapSignDocToken = response.data.token;
      console.log(
        `[ZapSign][contract:${contractId}] documento criado. token=${zapSignDocToken}`,
      );

      // ATUALIZA O STATUS E SALVA O TOKEN DO ZAPSIGN
      await contractRef.update({
        status: 'sent_to_signature',
        provider: 'ZapSign',
        zapSignToken: zapSignDocToken,
        providerToken: zapSignDocToken,
        providerStatus: response.data?.status || 'pending',
        signatureScenario: scenario,
        providerSigners: buildProviderSignerStates(response.data),
        signedFileUrl: null,
        signedFilePath: null,
        signedFileSha256: null,
        signedFileSize: null,
        signedFileUrlFetchedAt: null,
        declinedReason: null,
        signatureCreationInProgressAt: null,
        sentToSignatureAt: new Date(),
        sentAt: new Date(),
      });

      let signUrl = signerUrlForInitiator(response.data, initiator);
      if (!signUrl && zapSignDocToken) {
        const docResponse = await axios.get(
          `${ZAPSIGN_BASE_URL}/docs/${zapSignDocToken}/`,
          { headers: getZapSignHeaders() },
        );
        signUrl = signerUrlForInitiator(docResponse.data, initiator);
      }
      return res.status(200).json({
        success: true,
        message: 'Documento criado e enviado.',
        sign_url: signUrl,
        school_sign_url: initiator === 'ADMIN' ? signUrl : null,
        scenario,
      });
    }

    // CASO B: O contrato já existe no ZapSign ('sent_to_signature')
    if (contract.status === 'sent_to_signature') {
      console.log(
        `Documento para o contrato ${contractId} já existe. Usando token: ${contract.zapSignToken}`,
      );

      const response = await axios.get(
        `${ZAPSIGN_BASE_URL}/docs/${contract.zapSignToken}/`,
        { headers: getZapSignHeaders() },
      );
      const signUrl = signerUrlForInitiator(response.data, initiator);
      await contractRef.update({
        providerStatus: response.data?.status || contract.providerStatus || 'pending',
        providerSigners: buildProviderSignerStates(response.data),
        providerLastEventAt: providerEventDate(response.data),
      });
      return res.status(200).json({
        success: true,
        message: initiator === 'ADMIN'
          ? 'Link de assinatura da escola obtido.'
          : 'Link de assinatura do responsável obtido.',
        sign_url: signUrl,
        school_sign_url: initiator === 'ADMIN' ? signUrl : null,
        scenario: contract.signatureScenario || scenario,
      });
    }

    // Se chegar aqui, algo está errado com o status.
    return res.status(500).json({ error: 'Estado do contrato inválido.' });
  } catch (error: any) {
    if (creationLockRef) {
      await creationLockRef.update({ signatureCreationInProgressAt: null }).catch(() => undefined);
    }
    // Captura e loga o erro de forma mais detalhada
    console.error(
      'Erro ao enviar para ZapSign:',
      error.response?.data || error.message,
    );
    return res.status(500).json({ error: 'Falha ao processar o contrato.' });
  }
};

export const sendAddendumForSignature = async (req: Request, res: Response) => {
  const { addendumId, initiator } = req.body;
  const scenario = parseSignatureScenario(req.body?.scenario);

  if (!addendumId || !['ADMIN', 'PARENT'].includes(initiator)) {
    return res
      .status(400)
      .json({ error: 'addendumId e initiator são obrigatórios.' });
  }

  let creationLockRef: DocumentReference | null = null;
  try {
    logZapSignRuntime('addendum', addendumId);
    const addendumRef = db.collection('contractAddendums').doc(addendumId);
    const addendumDoc = await addendumRef.get();
    if (!addendumDoc.exists) {
      return res.status(404).json({ error: 'Aditivo não encontrado.' });
    }
    const addendum = addendumDoc.data() as ContractAddendum;

    if (!(await canSendSignatureRequest(req, addendum.financialResponsibleId, initiator))) {
      return res.status(403).json({ error: 'Você não tem permissão para operar este aditivo.' });
    }

    if (addendum.status === 'signed') {
      return res
        .status(400)
        .json({ error: 'Este aditivo já foi finalizado.' });
    }

    if (['declined', 'expired', 'deleted'].includes(addendum.status)) {
      return res.status(409).json({
        error: 'Este aditivo possui um estado final no provedor. Gere uma nova versão antes de reenviar.',
      });
    }

    if (addendum.status === 'pending') {
      if (!(await claimProviderCreation(addendumRef, 'pending'))) {
        return res.status(409).json({
          error: 'A criação deste documento já está em andamento. Aguarde alguns segundos e tente novamente.',
        });
      }
      creationLockRef = addendumRef;
      console.log(
        `Iniciando novo documento no ZapSign para o aditivo ${addendumId}...`,
      );

      for (const obsoleteToken of addendum.invalidatedProviderTokens || []) {
        await removeObsoleteProviderDocument(obsoleteToken);
      }

      const addendumData = await getAddendumSessionData(addendumId);
      const base64Pdf = await generateAddendumPdfAsBase64(addendumData);
      const addendumTemplateSnap = await db.collection('contractTemplates').doc(`${addendumData.year}-addendum`).get();
      const addendumTemplate = addendumTemplateSnap.exists && addendumTemplateSnap.data()?.status === 'published' ? addendumTemplateSnap.data() : null;
      await addendumRef.update({ templateSnapshot: { kind: 'addendum', year: addendumData.year, version: Number(addendumTemplate?.version || 0), architecture: addendumTemplate?.blocks?.length ? 'blocks' : 'fallback', ...(addendumTemplate?.blocks?.length ? { blocks: addendumTemplate.blocks } : {}) } });
      const signerPhone = getResponsiblePhoneDigits(
        addendumData.financialResponsible,
      );
      if (!signerPhone) {
        throw new Error(
          'Responsável financeiro sem telefone válido para envio à ZapSign.',
        );
      }

      const signerConfig = buildSignerPayload(
        addendumData.financialResponsible,
        signerPhone,
        addendumId,
        scenario,
        `${process.env.FRONTEND_URL}/contratos/${addendumData.contractId}?addendumId=${addendumId}&signature=completed`,
      );

      const zapSignPayload = {
        external_id: providerExternalId('addendum', addendumId, addendum.signatureVersion),
        name: `Aditivo KL Minas - ${addendumData.financialResponsible.name}`,
        base64_pdf: base64Pdf,
        signers: signerConfig.signers,
        signature_order_active: signerConfig.signature_order_active,
        metadata: [
          { key: 'kl_entity_type', value: 'addendum' },
          { key: 'kl_entity_id', value: addendumId },
          { key: 'kl_signature_scenario', value: scenario },
        ],
      };

      const response = await axios.post(
        `${ZAPSIGN_BASE_URL}/docs/`,
        zapSignPayload,
        {
          headers: getZapSignHeaders(),
        },
      );
      const zapSignDocToken = response.data.token;
      console.log(
        `[ZapSign][addendum:${addendumId}] documento criado. token=${zapSignDocToken}`,
      );

      await addendumRef.update({
        status: 'sent',
        provider: 'ZapSign',
        zapSignToken: zapSignDocToken,
        providerToken: zapSignDocToken,
        providerStatus: response.data?.status || 'pending',
        signatureScenario: scenario,
        providerSigners: buildProviderSignerStates(response.data),
        signedFileUrl: null,
        signedFilePath: null,
        signedFileSha256: null,
        signedFileSize: null,
        signedFileUrlFetchedAt: null,
        declinedReason: null,
        signatureCreationInProgressAt: null,
        sentAt: new Date(),
      });

      let signUrl = signerUrlForInitiator(response.data, initiator);
      if (!signUrl && zapSignDocToken) {
        const docResponse = await axios.get(
          `${ZAPSIGN_BASE_URL}/docs/${zapSignDocToken}/`,
          { headers: getZapSignHeaders() },
        );
        signUrl = signerUrlForInitiator(docResponse.data, initiator);
      }

      return res.status(200).json({
        success: true,
        message: 'Documento criado e enviado.',
        sign_url: signUrl,
        school_sign_url: initiator === 'ADMIN' ? signUrl : null,
        scenario,
      });
    }

    if (addendum.status === 'sent') {
      console.log(
        `Documento para o aditivo ${addendumId} já existe. Usando token: ${addendum.zapSignToken}`,
      );

      const response = await axios.get(
        `${ZAPSIGN_BASE_URL}/docs/${addendum.zapSignToken}/`,
        { headers: getZapSignHeaders() },
      );
      const signUrl = signerUrlForInitiator(response.data, initiator);
      await addendumRef.update({
        providerStatus: response.data?.status || addendum.providerStatus || 'pending',
        providerSigners: buildProviderSignerStates(response.data),
        providerLastEventAt: providerEventDate(response.data),
      });
      return res.status(200).json({
        success: true,
        message: initiator === 'ADMIN'
          ? 'Link de assinatura da escola obtido.'
          : 'Link de assinatura do responsável obtido.',
        sign_url: signUrl,
        school_sign_url: initiator === 'ADMIN' ? signUrl : null,
        scenario: addendum.signatureScenario || scenario,
      });
    }

    return res.status(500).json({ error: 'Estado do aditivo inválido.' });
  } catch (error: any) {
    if (creationLockRef) {
      await creationLockRef.update({ signatureCreationInProgressAt: null }).catch(() => undefined);
    }
    console.error(
      'Erro ao enviar aditivo para ZapSign:',
      error.response?.data || error.message,
    );
    return res.status(500).json({ error: 'Falha ao processar o aditivo.' });
  }
};

const createZapSignDocumentFromUploadedPdf = async ({
  externalId,
  name,
  pdfBuffer,
  signers,
}: {
  externalId: string;
  name: string;
  pdfBuffer: Buffer;
  signers: any[];
}) => {
  const payload = {
    external_id: externalId,
    name,
    base64_pdf: pdfBuffer.toString('base64'),
    signers,
    signature_order_active: false,
    metadata: [
      { key: 'kl_external_parent_signature', value: 'true' },
      { key: 'kl_signature_scenario', value: 'school_only_after_parent_signed' },
    ],
  };

  const response = await axios.post(
    `${ZAPSIGN_BASE_URL}/docs/`,
    payload,
    { headers: getZapSignHeaders() },
  );

  return {
    token: response.data?.token as string | undefined,
    document: response.data,
  };
};

export const uploadSignedContractFile = async (req: Request, res: Response) => {
  // Assinaturas manuais/uploads foram removidos do produto. Contratos devem
  // nascer e ser assinados exclusivamente na ZapSign.
  return res.status(410).json({ error: 'Upload de contrato assinado desativado. Use exclusivamente a ZapSign.' });
  /* legacy implementation retained below for historical reference
  const { contractId } = req.body;
  const file = (req as any).file as Express.Multer.File | undefined;
  const requesterUid = req.user?.uid;

  if (!requesterUid) {
    return res.status(401).json({ error: 'Usuário não autenticado.' });
  }
  if (!contractId || !file) {
    return res.status(400).json({ error: 'contractId e arquivo PDF são obrigatórios.' });
  }
  if (file.mimetype !== 'application/pdf') {
    return res.status(400).json({ error: 'O arquivo enviado deve ser um PDF.' });
  }

  try {
    const contractRef = db.collection('contracts').doc(contractId);
    const contractSnap = await contractRef.get();
    if (!contractSnap.exists) {
      return res.status(404).json({ error: 'Contrato não encontrado.' });
    }
    const contract = contractSnap.data() as Contract;

    const canAccess = await canUserAccessResponsible(requesterUid, contract.financialResponsibleId);
    if (!canAccess) {
      return res.status(403).json({ error: 'Você não tem permissão para este contrato.' });
    }
    if (contract.status === 'signed') {
      return res.status(409).json({ error: 'Contrato já assinado. Não é permitido sobrescrever.' });
    }
    if (contract.zapSignToken) {
      return res.status(409).json({ error: 'Contrato já enviado para assinatura. Upload bloqueado para evitar sobrescrita.' });
    }

    const responsibleSnap = await db
      .collection('financialResponsibles')
      .doc(contract.financialResponsibleId)
      .get();
    const responsible = responsibleSnap.exists
      ? (responsibleSnap.data() as { name?: string; email?: string; phone?: string })
      : { name: 'Responsável' };
    const signerConfig = buildSignerPayload(
      responsible,
      normalizePhone(responsible.phone),
      contractId,
      'school_only_after_parent_signed',
      `${process.env.FRONTEND_URL}/contratos/${contractId}?signature=completed`,
    );

    const created = await createZapSignDocumentFromUploadedPdf({
      externalId: contractId,
      name: `Contrato Assinado (Upload) - ${responsible.name || contractId}`,
      pdfBuffer: file.buffer,
      signers: signerConfig.signers,
    });

    if (!created.token) {
      return res.status(500).json({ error: 'ZapSign não retornou token do documento.' });
    }

    await contractRef.update({
      status: 'sent_to_signature',
      provider: 'ZapSign',
      zapSignToken: created.token,
      providerToken: created.token,
      providerStatus: created.document?.status || 'pending',
      signatureScenario: 'school_only_after_parent_signed',
      providerSigners: buildProviderSignerStates(created.document),
      signedFileUrl: null,
      signedFilePath: null,
      signedFileSha256: null,
      signedFileSize: null,
      signedFileUrlFetchedAt: null,
      sentToSignatureAt: new Date(),
      uploadSource: 'manual_signed_upload',
      uploadSignedFileName: file.originalname,
      uploadSignedBy: requesterUid,
      uploadSignedAt: new Date(),
    } as any);

    return res.status(200).json({
      success: true,
      message: 'PDF assinado pelo responsável enviado; aguardando assinatura da escola.',
      sign_url: signerUrlForInitiator(created.document, 'ADMIN'),
      school_sign_url: signerUrlForInitiator(created.document, 'ADMIN'),
      scenario: 'school_only_after_parent_signed',
    });
  } catch (error: any) {
    console.error('Erro no upload assinado de contrato:', error.response?.data || error.message);
    return res.status(500).json({ error: 'Falha ao enviar arquivo assinado do contrato.' });
  }
  */
};

export const uploadSignedAddendumFile = async (req: Request, res: Response) => {
  // Assinaturas manuais/uploads foram removidos do produto. Aditivos devem
  // nascer e ser assinados exclusivamente na ZapSign.
  return res.status(410).json({ error: 'Upload de aditivo assinado desativado. Use exclusivamente a ZapSign.' });
  /* legacy implementation retained below for historical reference
  const { addendumId } = req.body;
  const file = (req as any).file as Express.Multer.File | undefined;
  const requesterUid = req.user?.uid;

  if (!requesterUid) {
    return res.status(401).json({ error: 'Usuário não autenticado.' });
  }
  if (!addendumId || !file) {
    return res.status(400).json({ error: 'addendumId e arquivo PDF são obrigatórios.' });
  }
  if (file.mimetype !== 'application/pdf') {
    return res.status(400).json({ error: 'O arquivo enviado deve ser um PDF.' });
  }

  try {
    const addendumRef = db.collection('contractAddendums').doc(addendumId);
    const addendumSnap = await addendumRef.get();
    if (!addendumSnap.exists) {
      return res.status(404).json({ error: 'Aditivo não encontrado.' });
    }
    const addendum = addendumSnap.data() as ContractAddendum;

    const canAccess = await canUserAccessResponsible(requesterUid, addendum.financialResponsibleId);
    if (!canAccess) {
      return res.status(403).json({ error: 'Você não tem permissão para este aditivo.' });
    }
    if (addendum.status === 'signed') {
      return res.status(409).json({ error: 'Aditivo já assinado. Não é permitido sobrescrever.' });
    }
    if (addendum.zapSignToken) {
      return res.status(409).json({ error: 'Aditivo já enviado para assinatura. Upload bloqueado para evitar sobrescrita.' });
    }

    const responsibleSnap = await db
      .collection('financialResponsibles')
      .doc(addendum.financialResponsibleId)
      .get();
    const responsible = responsibleSnap.exists
      ? (responsibleSnap.data() as { name?: string; email?: string; phone?: string })
      : { name: 'Responsável' };
    const signerConfig = buildSignerPayload(
      responsible,
      normalizePhone(responsible.phone),
      addendumId,
      'school_only_after_parent_signed',
      `${process.env.FRONTEND_URL}/contratos/${addendum.contractId}?addendumId=${addendumId}&signature=completed`,
    );

    const created = await createZapSignDocumentFromUploadedPdf({
      externalId: `addendum:${addendumId}`,
      name: `Aditivo Assinado (Upload) - ${responsible.name || addendumId}`,
      pdfBuffer: file.buffer,
      signers: signerConfig.signers,
    });

    if (!created.token) {
      return res.status(500).json({ error: 'ZapSign não retornou token do documento.' });
    }

    await addendumRef.update({
      status: 'sent',
      provider: 'ZapSign',
      zapSignToken: created.token,
      providerToken: created.token,
      providerStatus: created.document?.status || 'pending',
      signatureScenario: 'school_only_after_parent_signed',
      providerSigners: buildProviderSignerStates(created.document),
      signedFileUrl: null,
      signedFilePath: null,
      signedFileSha256: null,
      signedFileSize: null,
      signedFileUrlFetchedAt: null,
      sentAt: new Date(),
      uploadSource: 'manual_signed_upload',
      uploadSignedFileName: file.originalname,
      uploadSignedBy: requesterUid,
      uploadSignedAt: new Date(),
    } as any);

    return res.status(200).json({
      success: true,
      message: 'PDF assinado pelo responsável enviado; aguardando assinatura da escola.',
      sign_url: signerUrlForInitiator(created.document, 'ADMIN'),
      school_sign_url: signerUrlForInitiator(created.document, 'ADMIN'),
      scenario: 'school_only_after_parent_signed',
    });
  } catch (error: any) {
    console.error('Erro no upload assinado de aditivo:', error.response?.data || error.message);
    return res.status(500).json({ error: 'Falha ao enviar arquivo assinado do aditivo.' });
  }
  */
};

export const getContractSignedFile = async (req: Request, res: Response) => {
  const { contractId } = req.params;
  const requesterUid = req.user?.uid;
  if (!requesterUid) return res.status(401).json({ error: 'Usuário não autenticado.' });

  try {
    const contractRef = db.collection('contracts').doc(contractId);
    const contractSnap = await contractRef.get();
    if (!contractSnap.exists) return res.status(404).json({ error: 'Contrato não encontrado.' });

    const contract = contractSnap.data() as Contract;
    const canAccess = await canUserAccessResponsible(requesterUid, contract.financialResponsibleId);
    if (!canAccess) return res.status(403).json({ error: 'Sem permissão para este contrato.' });

    if (contract.status !== 'signed') {
      return res.status(409).json({ error: 'Contrato ainda não está assinado.' });
    }

    const signedFileUrl = await resolveSignedFileUrl(
      contract,
      contractRef,
      'contract',
      contractId,
    );
    if (!signedFileUrl) {
      return res.status(404).json({ error: 'Arquivo assinado ainda indisponível na ZapSign.' });
    }

    return res.status(200).json({ success: true, signedFileUrl });
  } catch (error: any) {
    console.error('Erro ao recuperar contrato assinado:', error.response?.data || error.message);
    return res.status(500).json({ error: 'Falha ao recuperar contrato assinado.' });
  }
};

export const getAddendumSignedFile = async (req: Request, res: Response) => {
  const { addendumId } = req.params;
  const requesterUid = req.user?.uid;
  if (!requesterUid) return res.status(401).json({ error: 'Usuário não autenticado.' });

  try {
    const addendumRef = db.collection('contractAddendums').doc(addendumId);
    const addendumSnap = await addendumRef.get();
    if (!addendumSnap.exists) return res.status(404).json({ error: 'Aditivo não encontrado.' });

    const addendum = addendumSnap.data() as ContractAddendum;
    const canAccess = await canUserAccessResponsible(requesterUid, addendum.financialResponsibleId);
    if (!canAccess) return res.status(403).json({ error: 'Sem permissão para este aditivo.' });

    if (addendum.status !== 'signed') {
      return res.status(409).json({ error: 'Aditivo ainda não está assinado.' });
    }

    const signedFileUrl = await resolveSignedFileUrl(
      addendum,
      addendumRef,
      'addendum',
      addendumId,
    );
    if (!signedFileUrl) {
      return res.status(404).json({ error: 'Arquivo assinado ainda indisponível na ZapSign.' });
    }

    return res.status(200).json({ success: true, signedFileUrl });
  } catch (error: any) {
    console.error('Erro ao recuperar aditivo assinado:', error.response?.data || error.message);
    return res.status(500).json({ error: 'Falha ao recuperar aditivo assinado.' });
  }
};

export const zapSignWebhookHandler = async (req: Request, res: Response) => {
  if (!ZAPSIGN_WEBHOOK_SECRET) {
    console.error('[ZapSign][webhook] ZAPSIGN_WEBHOOK_SECRET não configurado.');
    return res.status(500).json({ error: 'Webhook não configurado.' });
  }

  const receivedSecret = String(req.header(ZAPSIGN_WEBHOOK_SECRET_HEADER) || '');
  const expected = Buffer.from(ZAPSIGN_WEBHOOK_SECRET);
  const received = Buffer.from(receivedSecret);
  if (
    expected.length !== received.length ||
    !crypto.timingSafeEqual(expected, received)
  ) {
    console.warn('[ZapSign][webhook] header secreto inválido.');
    return res.status(401).json({ error: 'Webhook não autorizado.' });
  }

  const payload = req.body || {};
  const eventType = String(
    payload?.event_type || payload?.event?.type || payload?.type || '',
  ).toLowerCase();
  const docPayload =
    payload?.doc ||
    payload?.document ||
    payload?.event?.doc ||
    payload?.data?.doc ||
    payload?.data?.document ||
    payload?.data ||
    payload;
  const externalId = String(docPayload?.external_id || docPayload?.externalId || '');
  if (!externalId) {
    console.warn(`[ZapSign][webhook] external_id ausente. type=${eventType || 'unknown'}`);
    return res.sendStatus(200);
  }

  if (
    typeof docPayload?.sandbox === 'boolean' &&
    docPayload.sandbox !== (ZAPSIGN_ENV === 'sandbox')
  ) {
    console.warn(`[ZapSign][webhook] ambiente incompatível. sandbox=${docPayload.sandbox}`);
    // O documento pode ser uma versão antiga criada em outro ambiente e
    // estar recebendo, por exemplo, um evento de exclusão após a migração
    // para sandbox. O evento não deve ser processado, mas precisa ser
    // reconhecido para impedir retries e a desativação do webhook.
    return res.sendStatus(200);
  }

  try {
    const versionedMatch = externalId.match(/^(contract|addendum):(.+):v(\d+)$/);
    const isAddendum = versionedMatch
      ? versionedMatch[1] === 'addendum'
      : externalId.startsWith('addendum:');
    const entityId = versionedMatch
      ? versionedMatch[2]
      : isAddendum
        ? externalId.replace('addendum:', '')
        : externalId;
    const ref = isAddendum
      ? db.collection('contractAddendums').doc(entityId)
      : db.collection('contracts').doc(entityId);
    const snapshot = await ref.get();
    if (!snapshot.exists) {
      console.warn(`[ZapSign][webhook] registro não encontrado. external_id=${externalId}`);
      return res.sendStatus(200);
    }

    const current = snapshot.data() as Contract | ContractAddendum;
    const eventVersion = versionedMatch ? Number(versionedMatch[3]) : null;
    if (
      (current.signatureVersion || 1) !== (eventVersion || 1) ||
      (!versionedMatch && (current.signatureVersion || 1) > 1)
    ) {
      console.warn(`[ZapSign][webhook] versão obsoleta ignorada. external_id=${externalId}`);
      return res.sendStatus(200);
    }
    const providerToken = String(
      docPayload?.token || docPayload?.doc_token || docPayload?.id || '',
    );
    if (
      providerToken &&
      ((current.zapSignToken && current.zapSignToken !== providerToken) ||
        current.invalidatedProviderTokens?.includes(providerToken))
    ) {
      console.warn(`[ZapSign][webhook] token divergente. external_id=${externalId}`);
      return res.sendStatus(200);
    }

    const eventDate = providerEventDate(docPayload);
    const providerStatus = String(docPayload?.status || '');
    const providerSigners = buildProviderSignerStates(docPayload);
    const signedFileUrl =
      docPayload?.signed_file ||
      docPayload?.signed_file_url ||
      docPayload?.download_url ||
      null;

    const baseUpdate: Record<string, unknown> = {
      provider: 'ZapSign',
      providerToken: providerToken || current.providerToken || current.zapSignToken || null,
      providerStatus: providerStatus || current.providerStatus || null,
      providerLastEventAt: eventDate,
      ...(providerSigners.length ? { providerSigners } : {}),
    };

    if (eventType === 'doc_signed' && providerStatus === 'signed') {
      let archive = null;
      if (!current.signedFilePath && signedFileUrl) {
        try {
          archive = await archiveSignedFile(
            signedFileUrl,
            isAddendum ? 'addendum' : 'contract',
            entityId,
            providerToken || current.zapSignToken || 'unknown',
          );
        } catch (archiveError: any) {
          console.error('[ZapSign][archive] falha ao arquivar PDF:', archiveError.message);
        }
      }

      Object.assign(baseUpdate, {
        status: 'signed',
        signedFileUrl: signedFileUrl || current.signedFileUrl || null,
        signedFileUrlFetchedAt: signedFileUrl ? new Date() : current.signedFileUrlFetchedAt || null,
        signedAt: current.signedAt || eventDate,
        ...(archive
          ? {
              signedFilePath: archive.storagePath,
              signedFileSha256: archive.sha256,
              signedFileSize: archive.size,
            }
          : {}),
      });
    } else if (eventType === 'doc_signed') {
      // doc_signed também é disparado para assinaturas parciais.
      Object.assign(baseUpdate, { status: isAddendum ? 'sent' : 'sent_to_signature' });
    } else if (eventType === 'doc_refused') {
      Object.assign(baseUpdate, {
        status: 'declined',
        declinedReason: docPayload?.rejected_reason || null,
      });
    } else if (eventType === 'doc_expired') {
      Object.assign(baseUpdate, { status: 'expired' });
    } else if (eventType === 'doc_deleted') {
      Object.assign(baseUpdate, { status: 'deleted' });
    } else if (eventType === 'doc_expiration_alert') {
      Object.assign(baseUpdate, {
        providerExpirationDate: docPayload?.expiration_date || null,
      });
    } else if (!['doc_created', 'created_signer', 'doc_viewed', 'doc_read_confirmation', 'signature_notification_sent', 'email_bounce', 'signer_authentication_failed'].includes(eventType)) {
      console.log(`[ZapSign][webhook] evento não mapeado: ${eventType}`);
    }

    await ref.update(baseUpdate);
    console.log(`[ZapSign][webhook] ${externalId} processado: ${eventType || 'unknown'} status=${providerStatus || 'n/a'}`);
    return res.sendStatus(200);
  } catch (error: any) {
    console.error('[ZapSign][webhook] erro ao processar:', error.response?.data || error.message);
    return res.status(500).json({ error: 'Falha ao processar webhook.' });
  }
};

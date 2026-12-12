/* eslint-disable @typescript-eslint/no-explicit-any */
// Em: backend/src/controllers/userController.ts

import { Request, Response } from 'express';
import * as admin from 'firebase-admin';
import { createClient } from '@supabase/supabase-js';

// --- INICIALIZAÇÃO DO CLIENTE SUPABASE (somente com chaves de ambiente) ---
// Usaremos as variáveis de ambiente que configuramos no Render.
const supabaseAdmin = createClient(
    process.env.VITE_SUPABASE_URL!,
    process.env.VITE_SUPABASE_SERVICE_KEY!
);

function toE164BR(phone?: string | { ddd?: string; number?: string }): string | undefined {
    if (!phone) return undefined;

    const rawPhone = typeof phone === 'string'
        ? phone
        : `${phone.ddd ?? ''}${phone.number ?? ''}`;
    const digits = rawPhone.replace(/\D/g, '');

    // precisa ter DDD(2) + número(8 ou 9) => 10 ou 11 dígitos
    if (!/^\d{10,11}$/.test(digits)) return undefined;

    return `+55${digits}`;
}

function normalizeDocument(document?: string) {
    return String(document || '').replace(/\D/g, '');
}

function normalizeEmail(email?: string) {
    return String(email || '').trim().toLowerCase();
}

function isValidCpf(value?: string) {
    const cpf = normalizeDocument(value);
    if (cpf.length !== 11 || /^(\d)\1{10}$/.test(cpf)) return false;
    let sum = 0;
    for (let i = 0; i < 9; i++) sum += Number(cpf[i]) * (10 - i);
    let digit = (sum * 10) % 11;
    if (digit === 10) digit = 0;
    if (digit !== Number(cpf[9])) return false;
    sum = 0;
    for (let i = 0; i < 10; i++) sum += Number(cpf[i]) * (11 - i);
    digit = (sum * 10) % 11;
    if (digit === 10) digit = 0;
    return digit === Number(cpf[10]);
}

async function writeIdentityAudit(action: string, actorId: string | undefined, targetId: string, details: Record<string, unknown> = {}) {
    await admin.firestore().collection('auditLogs').add({
        author: { id: actorId || 'system', role: 'identity-service' },
        action,
        target: { type: 'identity', id: targetId },
        details,
        createdAt: admin.firestore.FieldValue.serverTimestamp(),
    });
}

async function assertUniqueIdentity(document: string, email: string, exceptUid?: string, exceptTeacherId?: string) {
    const db = admin.firestore();
    const cpf = normalizeDocument(document);
    if (!isValidCpf(cpf)) throw Object.assign(new Error('CPF_INVALID'), { code: 'CPF_INVALID' });
    const profileCpf = await db.collection('userProfiles').where('document', '==', cpf).limit(2).get();
    const profileEmail = await db.collection('userProfiles').where('email', '==', email).limit(2).get();
    const teacherEmail = await db.collection('teachers').where('email', '==', email).limit(2).get();
    const otherCpf = profileCpf.docs.find((d) => d.id !== exceptUid);
    const otherEmail = profileEmail.docs.find((d) => d.id !== exceptUid);
    const otherTeacherEmail = teacherEmail.docs.find((d) => d.id !== exceptTeacherId && d.data()?.authUid !== exceptUid);
    if (otherCpf) throw Object.assign(new Error('CPF_DUPLICATE'), { code: 'CPF_DUPLICATE', owner: otherCpf.data()?.name });
    if (otherEmail || otherTeacherEmail) throw Object.assign(new Error('EMAIL_DUPLICATE'), { code: 'EMAIL_DUPLICATE', owner: (otherEmail || otherTeacherEmail)?.data()?.name });
}


// --- 1. PAYLOAD ALINHADO COM SUA TIPAGEM ---
// Este é o formato de dados que o frontend deve enviar.
interface CreateUserPayload {
    email: string;
    password: string; // Senha agora é obrigatória
    name: string;
    role: "root" | "admin" | "editor" | 'coordinator' | "teacher" | "user";
    phone?: string | { ddd?: string; number?: string };
    document?: string;
    linkTeacherId?: string;
    roles?: string[];
    // 'photoUrl' e 'isActive' serão definidos pelo backend.
}

// export const createUser = async (req: Request, res: Response) => {
//     try {
//         const { email, password, name, role, phone, document } = req.body as CreateUserPayload;

//         // --- Validação Aprimorada ---
//         if (!email || !password || !name || !role) {
//             return res.status(400).send({ error: 'Email, senha, nome e função são obrigatórios.' });
//         }

//         // --- 2. LÓGICA DO CONTADOR 'publicId' ---
//         const counterRef = admin.firestore().collection('counters').doc('userProfiles');

//         // Usamos uma transação para garantir que a leitura e a escrita do contador sejam atômicas.
//         // Isso evita que dois usuários sejam criados com o mesmo publicId ao mesmo tempo.
//         const newPublicId = await admin.firestore().runTransaction<number>(async (transaction) => {
//             const counterDoc = await transaction.get(counterRef);
//             if (!counterDoc.exists) {
//                 // Se o contador não existe, começa em 1.
//                 const nextId = 1;
//                 transaction.set(counterRef, { lastId: nextId });
//                 return nextId;
//             } else {
//                 // Se existe, incrementa o valor atual.
//                 const lastId = counterDoc.data()?.lastId || 0;
//                 const nextId = lastId + 1;
//                 transaction.update(counterRef, { lastId: nextId });
//                 return nextId;
//             }
//         });

//         // Pega o UID do admin que está fazendo a requisição, injetado pelo middleware
//         const adminUid = req.user?.uid;
//         if (!adminUid) {
//             return res.status(403).send({ error: 'ID do administrador não encontrado na autenticação.' });
//         }

//         // --- 3. Criar usuário no Firebase Auth ---
//         const userRecord = await admin.auth().createUser({
//             email,
//             password,
//             displayName: name,
//             phoneNumber: phone, // Se 'phone' for undefined, o Firebase ignora.
//         });

//         const uid = userRecord.uid;

//         // --- 4. Criar o perfil no Firestore com a estrutura correta ---
//         const userProfileRef = admin.firestore().collection('userProfiles').doc(uid);

//         // Monta o objeto do perfil do usuário
//         const userProfileData = {
//             id: uid,
//             publicId: newPublicId, // Usa o ID do contador
//             name,
//             email,
//             role,
//             phone: phone || null, // Garante que o campo exista, mesmo que nulo
//             document: document || null, // Garante que o campo exista, mesmo que nulo
//             photoUrl: null, // Começa sem foto
//             isActive: true, // Usuários criados pelo admin começam ativos

//             createdBy: adminUid,
//             updatedBy: adminUid,
//             createdAt: admin.firestore.FieldValue.serverTimestamp(),
//             updatedAt: admin.firestore.FieldValue.serverTimestamp(),
//         };

//         await userProfileRef.set(userProfileData);

//         // --- 5. Retornar resposta de sucesso ---
//         console.log(`Usuário ${name} (UID: ${uid}, PublicID: ${newPublicId}) criado com sucesso.`);
//         return res.status(201).send({
//             message: 'Usuário criado com sucesso!',
//             user: userProfileData, // Retorna o perfil completo criado
//         });


//     } catch (error: any) {
//         console.error('Erro ao criar usuário:', error);

//         if (error.code === 'auth/email-already-exists') {
//             return res.status(409).send({ error: 'O email fornecido já está em uso.' });
//         }
//         if (error.code === 'auth/invalid-password') {
//             return res.status(400).send({ error: 'A senha deve ter no mínimo 6 caracteres.' });
//         }

//         return res.status(500).send({ error: 'Ocorreu um erro interno no servidor.' });
//     }
// };

// Tipagem para o corpo da requisição de atualização

export const createUser = async (req: Request, res: Response) => {
    let createdAuthUid: string | undefined;
    try {
        const { email, password, name, role, phone, document, linkTeacherId } = req.body as CreateUserPayload;

        // --- Validação ---
        if (!email || !password || !name || !role) {
            return res.status(400).send({ error: 'Email, senha, nome e função são obrigatórios.' });
        }

        // Teacher exige phone obrigatório
        if (role === 'teacher' && !phone) {
            return res.status(400).send({ error: 'Para criar um professor, o telefone é obrigatório.' });
        }

        // --- Contador do user publicId ---
        const counterRef = admin.firestore().collection('counters').doc('userProfiles');

        const newPublicId = await admin.firestore().runTransaction<number>(async (transaction) => {
            const counterDoc = await transaction.get(counterRef);
            if (!counterDoc.exists) {
                const nextId = 1;
                transaction.set(counterRef, { lastId: nextId });
                return nextId;
            } else {
                const lastId = counterDoc.data()?.lastId || 0;
                const nextId = lastId + 1;
                transaction.update(counterRef, { lastId: nextId });
                return nextId;
            }
        });

        const adminUid = req.user?.uid;
        if (!adminUid) {
            return res.status(403).send({ error: 'ID do administrador não encontrado na autenticação.' });
        }

        const e164Phone = toE164BR(phone);

        const normalizedEmail = email.toLowerCase();
        const normalizedDocument = normalizeDocument(document);

        // CPF é a identidade estável da pessoa. E-mail identifica a conta,
        // mas não deve permitir que a mesma pessoa ganhe outra conta.
        if (['admin', 'editor', 'coordinator', 'teacher', 'user'].includes(role)) {
            if (normalizedDocument.length !== 11) {
                return res.status(400).send({ error: 'CPF obrigatório para este cargo.' });
            }
            const duplicateDocument = await admin.firestore()
                .collection('userProfiles')
                .where('document', 'in', [normalizedDocument, document])
                .limit(2).get();
            if (duplicateDocument.size > 1) return res.status(409).send({ error: 'Existem múltiplas contas com este CPF. Corrija a duplicidade antes de continuar.' });
            if (!duplicateDocument.empty) {
                const existing = duplicateDocument.docs[0];
                if (existing.id !== req.body.userId) {
                    return res.status(409).send({ error: 'Já existe uma conta administrativa com este CPF.', userId: existing.id });
                }
            }
        }

        if (role === 'teacher') {
            const existingTeacherSnap = await admin.firestore()
                .collection('teachers')
                .where('email', '==', normalizedEmail)
                .limit(2)
                .get();

            if (existingTeacherSnap.size > 1) return res.status(409).send({ error: 'Existem múltiplos professores com este e-mail. Corrija a duplicidade antes de continuar.' });
            if (!existingTeacherSnap.empty && !linkTeacherId) {
                const teacherDoc = existingTeacherSnap.docs[0];
                return res.status(409).send({
                    error: 'TEACHER_EMAIL_EXISTS',
                    teacherId: teacherDoc.id,
                    teacherName: teacherDoc.data()?.name || '',
                });
            }
        }

        // Reaproveita a conta Auth existente. Isso permite que uma pessoa
        // já cadastrada como pai/responsável também receba um perfil admin,
        // sem criar um segundo UID.
        let userRecord;
        try {
            userRecord = await admin.auth().getUserByEmail(normalizedEmail);
            await admin.auth().updateUser(userRecord.uid, { displayName: name, ...(e164Phone ? { phoneNumber: e164Phone } : {}) });
        } catch (error: any) {
            if (error.code !== 'auth/user-not-found') throw error;
            userRecord = await admin.auth().createUser({ email: normalizedEmail, password, displayName: name, ...(e164Phone ? { phoneNumber: e164Phone } : {}) });
            createdAuthUid = userRecord.uid;
        }

        const uid = userRecord.uid;

        // --- Criar perfil do usuário no Firestore ---
        const userProfileRef = admin.firestore().collection('userProfiles').doc(uid);

        const userProfileData = {
            id: uid,
            publicId: newPublicId,
            name,
            email: normalizedEmail,
            role,
            roles: [...new Set([...(Array.isArray((req.body as any).roles) ? (req.body as any).roles : []), role])],
            phone: e164Phone || phone || null,
            document: normalizedDocument || null,
            photoUrl: null,
            isActive: true,

            createdBy: adminUid,
            updatedBy: adminUid,
            createdAt: admin.firestore.FieldValue.serverTimestamp(),
            updatedAt: admin.firestore.FieldValue.serverTimestamp(),
        };

        await userProfileRef.set(userProfileData, { merge: true });

        // --- Se for teacher, criar ou vincular teacher profile ---
        if (role === 'teacher') {
            if (linkTeacherId) {
                const teacherRef = admin.firestore().collection('teachers').doc(linkTeacherId);
                await teacherRef.update({
                    name,
                    email: normalizedEmail,
                    phone: e164Phone || phone,
                    ...(normalizedDocument ? { document: normalizedDocument } : {}),
                    authUid: uid,
                    isActive: true,
                    updatedBy: adminUid,
                    updatedAt: admin.firestore.FieldValue.serverTimestamp(),
                });
            } else {
                const teacherCounterRef = admin.firestore().collection('counters').doc('teacherProfiles');

                const newTeacherPublicId = await admin.firestore().runTransaction<number>(async (transaction) => {
                    const counterDoc = await transaction.get(teacherCounterRef);
                    if (!counterDoc.exists) {
                        const nextId = 1;
                        transaction.set(teacherCounterRef, { lastId: nextId });
                        return nextId;
                    } else {
                        const lastId = counterDoc.data()?.lastId || 0;
                        const nextId = lastId + 1;
                        transaction.update(teacherCounterRef, { lastId: nextId });
                        return nextId;
                    }
                });

                const teacherRef = admin.firestore().collection('teachers').doc(uid);

                await teacherRef.set({
                    id: uid,
                    publicId: newTeacherPublicId,
                    name,
                    email: normalizedEmail,
                    phone: e164Phone || phone, // aqui phone é obrigatório (já validamos)
                    authUid: uid,
                    isActive: true,

                    createdBy: adminUid,
                    updatedBy: adminUid,
                    createdAt: admin.firestore.FieldValue.serverTimestamp(),
                    updatedAt: admin.firestore.FieldValue.serverTimestamp(),
                });
            }
        }

        const createdAuthUser = await admin.auth().getUser(uid);
        await admin.auth().setCustomUserClaims(uid, {
            ...(createdAuthUser.customClaims ?? {}),
            mustChangePassword: true,
        });

        {
            if (document || normalizedEmail) {
                const digits = String(document).replace(/\D/g, '');
                const masked = digits.length === 11
                    ? `${digits.slice(0, 3)}.${digits.slice(3, 6)}.${digits.slice(6, 9)}-${digits.slice(9)}`
                    : String(document);
                const [numericSnap, maskedSnap, emailResponsibleSnap, parentSnap] = await Promise.all([
                    digits ? admin.firestore().collection('financialResponsibles').where('document', '==', digits).limit(2).get() : Promise.resolve({ docs: [] } as any),
                    digits ? admin.firestore().collection('financialResponsibles').where('document', '==', masked).limit(2).get() : Promise.resolve({ docs: [] } as any),
                    admin.firestore().collection('financialResponsibles').where('email', '==', normalizedEmail).limit(2).get(),
                    admin.firestore().collection('parents').where('email', '==', normalizedEmail).limit(2).get(),
                ]);
                const responsibleDocs = [...numericSnap.docs, ...maskedSnap.docs, ...emailResponsibleSnap.docs].filter((doc, index, docs) => docs.findIndex((item) => item.id === doc.id) === index);
                if (responsibleDocs.length > 1) return res.status(409).send({ error: 'Os dados correspondem a múltiplos responsáveis financeiros. Corrija a duplicidade antes de continuar.' });
                const responsibleDoc = responsibleDocs[0];
                if (parentSnap.size > 1) return res.status(409).send({ error: 'O e-mail corresponde a múltiplos pais. Corrija a duplicidade antes de continuar.' });
                if (responsibleDoc) {
                    const responsibleData = responsibleDoc.data() as { authUid?: string };
                    if (!responsibleData.authUid || responsibleData.authUid === uid) {
                        await responsibleDoc.ref.update({ authUid: uid });
                    }
                }
                if (!parentSnap.empty) {
                        const parentDoc = parentSnap.docs[0];
                        const parentData = parentDoc.data() as { authUid?: string };
                        if (!parentData.authUid || parentData.authUid === uid) {
                            await parentDoc.ref.update({ authUid: uid });
                        }
                }
            }
        }

        console.log(`Usuário ${name} (UID: ${uid}, PublicID: ${newPublicId}) criado com sucesso.`);
        await writeIdentityAudit('IDENTITY_CREATED', adminUid, uid, { type: 'user', roles: userProfileData.roles });
        return res.status(201).send({
            message: 'Usuário criado com sucesso!',
            user: userProfileData,
        });
    } catch (error: any) {
        console.error('Erro ao criar usuário:', error);
        if (createdAuthUid) {
            try { await admin.auth().deleteUser(createdAuthUid); } catch (rollbackError) { console.error('Falha ao compensar Auth da criação:', rollbackError); }
        }

        if (error.code === 'auth/email-already-exists') {
            return res.status(409).send({ error: 'O email fornecido já está em uso.' });
        }
        if (error.code === 'auth/invalid-password') {
            return res.status(400).send({ error: 'A senha deve ter no mínimo 6 caracteres.' });
        }

        return res.status(500).send({ error: 'Ocorreu um erro interno no servidor.' });
    }
};


interface UpdateUserPayload {
    email?: string;
    password?: string; // Senha é opcional na atualização
    name?: string;
    role?: "root" | "admin" | "editor" | "teacher" | "user";
    phone?: string;
    document?: string;
    isActive?: boolean;
}

// export const updateUser = async (req: Request, res: Response) => {
//     try {
//         const { userId } = req.params; // Pega o ID do usuário a ser atualizado da URL
//         const data = req.body as UpdateUserPayload;
//         const adminUid = req.user?.uid;

//         if (!adminUid) {
//             return res.status(403).send({ error: 'ID do administrador não encontrado na autenticação.' });
//         }
//         if (Object.keys(data).length === 0) {
//             return res.status(400).send({ error: 'Nenhum dado fornecido para atualização.' });
//         }

//         // --- 1. Atualizar o Firebase Auth ---
//         const authUpdatePayload: admin.auth.UpdateRequest = {};
//         if (data.email) authUpdatePayload.email = data.email;
//         if (data.password) authUpdatePayload.password = data.password;
//         if (data.name) authUpdatePayload.displayName = data.name;
//         if (data.phone) authUpdatePayload.phoneNumber = data.phone;

//         if (Object.keys(authUpdatePayload).length > 0) {
//             await admin.auth().updateUser(userId, authUpdatePayload);
//         }

//         // --- 2. Atualizar o perfil no Firestore ---
//         const firestoreUpdatePayload: { [key: string]: any } = {};
//         // Mapeia os campos do payload para o objeto de atualização do Firestore
//         for (const key in data) {
//             if (key !== 'password') { // Nunca salvamos a senha no Firestore
//                 firestoreUpdatePayload[key] = data[key as keyof typeof data];
//             }
//         }
//         firestoreUpdatePayload.updatedAt = admin.firestore.FieldValue.serverTimestamp();
//         firestoreUpdatePayload.updatedBy = adminUid;

//         const userProfileRef = admin.firestore().collection('userProfiles').doc(userId);
//         await userProfileRef.update(firestoreUpdatePayload);

//         console.log(`Usuário (UID: ${userId}) atualizado com sucesso pelo admin (UID: ${adminUid}).`);
//         return res.status(200).send({ message: 'Usuário atualizado com sucesso!' });

//     } catch (error: any) {
//         console.error(`Erro ao atualizar usuário ${req.params.userId}:`, error);
//         if (error.code === 'auth/user-not-found') {
//             return res.status(404).send({ error: 'Usuário não encontrado no Firebase Authentication.' });
//         }
//         if (error.code === 'auth/email-already-exists') {
//             return res.status(409).send({ error: 'O email fornecido já está em uso por outro usuário.' });
//         }
//         return res.status(500).send({ error: 'Ocorreu um erro interno no servidor.' });
//     }
// };


export const updateUser = async (req: Request, res: Response) => {
    try {
        const { userId } = req.params;
        const data = req.body as UpdateUserPayload;
        const adminUid = req.user?.uid;

        if (!adminUid) {
            return res.status(403).send({ error: 'ID do administrador não encontrado na autenticação.' });
        }
        if (Object.keys(data).length === 0) {
            return res.status(400).send({ error: 'Nenhum dado fornecido para atualização.' });
        }

        const userProfileRef = admin.firestore().collection('userProfiles').doc(userId);
        const userProfileSnap = await userProfileRef.get();

        if (!userProfileSnap.exists) {
            return res.status(404).send({ error: 'Usuário não encontrado no Firestore.' });
        }

        const existingProfile = userProfileSnap.data() as any;
        const previousRole = existingProfile?.role as string | undefined;

        if (Array.isArray((data as any).roles)) {
            const allowedRoles = new Set(['root', 'admin', 'editor', 'coordinator', 'teacher', 'user', 'parent', 'financialResponsible']);
            (data as any).roles = [...new Set((data as any).roles.filter((value: unknown) => allowedRoles.has(String(value))))];
        }

        if (data.document || data.email) {
            const finalDocument = normalizeDocument(data.document ?? existingProfile.document);
            const finalEmail = normalizeEmail(data.email ?? existingProfile.email);
            await assertUniqueIdentity(finalDocument, finalEmail, userId);
            data.document = finalDocument;
            data.email = finalEmail;
        }

        // --- 1. Atualizar Firebase Auth ---
        const authBefore = await admin.auth().getUser(userId);
        const authUpdatePayload: admin.auth.UpdateRequest = {};
        if (data.email) authUpdatePayload.email = data.email;
        if (data.password) authUpdatePayload.password = data.password;
        if (data.name) authUpdatePayload.displayName = data.name;
        if (data.phone) {
            const e164Phone = toE164BR(data.phone);
            if (!e164Phone) {
                return res.status(400).send({ error: 'Telefone inválido. Use DDD + número (10 ou 11 dígitos).' });
            }
            authUpdatePayload.phoneNumber = e164Phone;
        }
        if (typeof data.isActive === 'boolean') authUpdatePayload.disabled = !data.isActive;

        if (Object.keys(authUpdatePayload).length > 0) {
            await admin.auth().updateUser(userId, authUpdatePayload);
        }

        // --- 2. Atualizar userProfiles/{uid} ---
        const firestoreUpdatePayload: Record<string, any> = {};
        for (const key in data) {
            const value = data[key as keyof typeof data];
            if (key !== 'password' && value !== undefined) {
                firestoreUpdatePayload[key] = value;
            }
        }
        firestoreUpdatePayload.updatedAt = admin.firestore.FieldValue.serverTimestamp();
        firestoreUpdatePayload.updatedBy = adminUid;

        try {
            await userProfileRef.update(firestoreUpdatePayload);
        } catch (firestoreError) {
            try {
                await admin.auth().updateUser(userId, {
                    email: authBefore.email,
                    displayName: authBefore.displayName,
                    disabled: authBefore.disabled,
                    ...(authBefore.phoneNumber ? { phoneNumber: authBefore.phoneNumber } : {}),
                });
            } catch (rollbackError) {
                console.error('Falha ao compensar atualização do Auth:', rollbackError);
            }
            throw firestoreError;
        }

        // Quando o administrativo adiciona/corrige o CPF de um parent,
        // sincroniza a projeção de domínio sem criar outra identidade.
        if (data.document !== undefined) {
            const parentMatches = await admin.firestore().collection('parents').where('authUid', '==', userId).get();
            if (parentMatches.size > 1) {
                return res.status(409).send({ error: 'Existem múltiplos registros de parent vinculados a este usuário. Corrija a duplicidade antes de informar o CPF.' });
            }
            if (!parentMatches.empty) {
                await parentMatches.docs[0].ref.update({ document: normalizeDocument(data.document), updatedBy: adminUid, updatedAt: admin.firestore.FieldValue.serverTimestamp() });
            }
        }

        // --- 3. Teacher profile: criar/atualizar/desativar conforme role ---
        // role final (após update)
        const finalRole = (data.role ?? previousRole) as string | undefined;

        // valores finais pra sincronizar no teacher
        const finalName = (data.name ?? existingProfile.name) as string | undefined;
        const finalEmail = (data.email ?? existingProfile.email) as string | undefined;
        const finalPhone = (data.phone ?? existingProfile.phone) as string | undefined;
        const finalDocument = normalizeDocument(data.document ?? existingProfile.document);
        const finalIsActive =
            typeof data.isActive === 'boolean' ? data.isActive : (existingProfile.isActive as boolean | undefined);

        const teacherMatches = await admin.firestore().collection('teachers').where('authUid', '==', userId).limit(2).get();
        if (teacherMatches.size > 1) return res.status(409).send({ error: 'Existem múltiplos professores vinculados a este usuário. Corrija a duplicidade antes de continuar.' });
        const teacherRef = teacherMatches.empty
            ? admin.firestore().collection('teachers').doc(userId)
            : teacherMatches.docs[0].ref;

        if (finalRole === 'teacher') {
            // Teacher exige email/phone/name
            if (!finalName || !finalEmail || !finalPhone) {
                return res.status(400).send({
                    error: 'Para manter/criar um professor, name/email/phone precisam estar preenchidos.',
                });
            }

            const teacherSnap = await teacherRef.get();

            if (!teacherSnap.exists) {
                // criar teacher profile com contador próprio
                const teacherCounterRef = admin.firestore().collection('counters').doc('teacherProfiles');

                const newTeacherPublicId = await admin.firestore().runTransaction<number>(async (transaction) => {
                    const counterDoc = await transaction.get(teacherCounterRef);
                    if (!counterDoc.exists) {
                        const nextId = 1;
                        transaction.set(teacherCounterRef, { lastId: nextId });
                        return nextId;
                    } else {
                        const lastId = counterDoc.data()?.lastId || 0;
                        const nextId = lastId + 1;
                        transaction.update(teacherCounterRef, { lastId: nextId });
                        return nextId;
                    }
                });

                await teacherRef.set({
                    id: userId,
                    publicId: newTeacherPublicId,
                    name: finalName,
                    email: finalEmail,
                    phone: finalPhone,
                    document: finalDocument,
                    authUid: userId,
                    isActive: typeof finalIsActive === 'boolean' ? finalIsActive : true,

                    createdBy: adminUid,
                    updatedBy: adminUid,
                    createdAt: admin.firestore.FieldValue.serverTimestamp(),
                    updatedAt: admin.firestore.FieldValue.serverTimestamp(),
                });
            } else {
                // atualizar teacher profile
                await teacherRef.update({
                    name: finalName,
                    email: finalEmail,
                    phone: finalPhone,
                    document: finalDocument,
                    authUid: userId,
                    // Mantém sincronizado com userProfiles, se vier
                    ...(typeof finalIsActive === 'boolean' ? { isActive: finalIsActive } : {}),

                    updatedBy: adminUid,
                    updatedAt: admin.firestore.FieldValue.serverTimestamp(),
                });
            }
        } else if (previousRole === 'teacher' && finalRole !== 'teacher') {
            // saiu de teacher -> desativar (não deletar)
            const teacherSnap = await teacherRef.get();
            if (teacherSnap.exists) {
                await teacherRef.update({
                    isActive: false,
                    updatedBy: adminUid,
                    updatedAt: admin.firestore.FieldValue.serverTimestamp(),
                });
            }
        }

        if (finalRole === 'user') {
            const finalDocument = (data.document ?? existingProfile.document) as string | undefined;
            const finalEmail = (data.email ?? existingProfile.email) as string | undefined;
            const normalizedEmail = (finalEmail || '').toLowerCase();

            if (finalDocument) {
                const responsiblesSnap = await admin.firestore()
                    .collection('financialResponsibles')
                    .where('document', '==', normalizeDocument(finalDocument))
                    .limit(2)
                    .get();
                if (responsiblesSnap.size > 1) return res.status(409).send({ error: 'O CPF corresponde a múltiplos responsáveis financeiros. Corrija a duplicidade antes de continuar.' });
                if (!responsiblesSnap.empty) {
                    const responsibleDoc = responsiblesSnap.docs[0];
                    const responsibleData = responsibleDoc.data() as { authUid?: string };
                    if (!responsibleData.authUid || responsibleData.authUid === userId) {
                        await responsibleDoc.ref.update({ authUid: userId });
                    }
                } else if (normalizedEmail) {
                    const parentsSnap = await admin.firestore()
                        .collection('parents')
                        .where('email', '==', normalizedEmail)
                        .limit(2)
                        .get();
                    if (parentsSnap.size > 1) return res.status(409).send({ error: 'O e-mail corresponde a múltiplos pais. Corrija a duplicidade antes de continuar.' });
                    if (!parentsSnap.empty) {
                        const parentDoc = parentsSnap.docs[0];
                        const parentData = parentDoc.data() as { authUid?: string };
                        if (!parentData.authUid || parentData.authUid === userId) {
                            await parentDoc.ref.update({ authUid: userId });
                        }
                    }
                }
            }
        }

        console.log(`Usuário (UID: ${userId}) atualizado com sucesso pelo admin (UID: ${adminUid}).`);
        await writeIdentityAudit('IDENTITY_UPDATED', adminUid, userId, { type: 'user', fields: Object.keys(data) });
        return res.status(200).send({ message: 'Usuário atualizado com sucesso!' });
    } catch (error: any) {
        console.error(`Erro ao atualizar usuário ${req.params.userId}:`, error);

        if (error.code === 'auth/user-not-found') {
            return res.status(404).send({ error: 'Usuário não encontrado no Firebase Authentication.' });
        }
        if (error.code === 'auth/email-already-exists') {
            return res.status(409).send({ error: 'O email fornecido já está em uso por outro usuário.' });
        }

        return res.status(500).send({ error: 'Ocorreu um erro interno no servidor.' });
    }
};

// Fluxo único de professores. O ID antigo do documento teachers é preservado;
// authUid é a chave de vínculo com userProfiles/Auth.
export const createTeacher = async (req: Request, res: Response) => {
    let createdAuthUid: string | undefined;
    try {
        const { name, email, phone, document } = req.body as { name?: string; email?: string; phone?: string; document?: string };
        const adminUid = req.user?.uid;
        const normalizedEmail = normalizeEmail(email);
        const normalizedPhone = String(phone || '').replace(/\D/g, '');
        if (!name || !normalizedEmail || !normalizedPhone || !document) return res.status(400).send({ error: 'Nome, e-mail, telefone e CPF são obrigatórios.' });
        const e164Phone = toE164BR(normalizedPhone);
        if (!e164Phone) return res.status(400).send({ error: 'Telefone inválido.' });
        await assertUniqueIdentity(document, normalizedEmail);
        const authUser = await admin.auth().createUser({ email: normalizedEmail, password: 'kl2026_123456', displayName: name, phoneNumber: e164Phone });
        createdAuthUid = authUser.uid;
        await admin.auth().setCustomUserClaims(authUser.uid, { mustChangePassword: true });
        const db = admin.firestore();
        const profileRef = db.collection('userProfiles').doc(authUser.uid);
        const teacherRef = db.collection('teachers').doc();
        const counterRef = db.collection('counters').doc('userProfiles');
        const teacherCounterRef = db.collection('counters').doc('teacherProfiles');
        const result = await db.runTransaction(async (tx) => {
            const [counter, teacherCounter] = await Promise.all([tx.get(counterRef), tx.get(teacherCounterRef)]);
            const publicId = (counter.data()?.lastId || 0) + 1;
            const teacherPublicId = (teacherCounter.data()?.lastId || 0) + 1;
            tx.set(counterRef, { lastId: publicId }, { merge: true });
            tx.set(teacherCounterRef, { lastId: teacherPublicId }, { merge: true });
            const now = admin.firestore.FieldValue.serverTimestamp();
            tx.set(profileRef, { id: authUser.uid, publicId, name, email: normalizedEmail, phone: normalizedPhone, document: normalizeDocument(document), role: 'teacher', roles: ['teacher'], isActive: true, createdBy: adminUid, updatedBy: adminUid, createdAt: now, updatedAt: now });
            tx.set(teacherRef, { id: teacherRef.id, publicId: teacherPublicId, name, email: normalizedEmail, phone: normalizedPhone, document: normalizeDocument(document), authUid: authUser.uid, isActive: true, createdBy: adminUid, updatedBy: adminUid, createdAt: now, updatedAt: now });
            return { uid: authUser.uid, teacherId: teacherRef.id };
        });
        await writeIdentityAudit('IDENTITY_CREATED', adminUid, result.uid, { type: 'teacher', teacherId: result.teacherId });
        return res.status(201).send(result);
    } catch (error: any) {
        if (createdAuthUid) {
            try { await admin.auth().deleteUser(createdAuthUid); } catch (rollbackError) { console.error('Falha ao compensar Auth do professor:', rollbackError); }
        }
        if (error.code === 'CPF_INVALID') return res.status(400).send({ error: 'CPF inválido.' });
        if (error.code === 'CPF_DUPLICATE') return res.status(409).send({ error: `CPF já pertence a ${error.owner || 'outro usuário'}.` });
        if (error.code === 'EMAIL_DUPLICATE' || error.code === 'auth/email-already-exists') return res.status(409).send({ error: `E-mail já pertence a ${error.owner || 'outro usuário'}.` });
        console.error('Erro ao criar professor:', error);
        return res.status(500).send({ error: 'Não foi possível criar o professor.' });
    }
};

export const updateTeacherProfile = async (req: Request, res: Response) => {
    try {
        const { teacherId } = req.params;
        const { name, email, phone, document } = req.body as { name?: string; email?: string; phone?: string; document?: string };
        const adminUid = req.user?.uid;
        const db = admin.firestore();
        const teacherRef = db.collection('teachers').doc(teacherId);
        const teacherSnap = await teacherRef.get();
        if (!teacherSnap.exists) return res.status(404).send({ error: 'Professor não encontrado.' });
        const current = teacherSnap.data() as any;
        if (current.name === 'A DEFINIR') return res.status(400).send({ error: 'O professor A DEFINIR não possui login e não pode ser editado neste fluxo.' });
        const uid = current.authUid;
        if (!uid) return res.status(409).send({ error: 'Professor sem perfil de usuário vinculado. Faça a migração antes de editar.' });
        const finalName = name || current.name;
        const finalEmail = normalizeEmail(email || current.email);
        const finalPhone = String(phone || current.phone || '').replace(/\D/g, '');
        const finalDocument = normalizeDocument(document || current.document);
        await assertUniqueIdentity(finalDocument, finalEmail, uid, teacherId);
        const authBefore = await admin.auth().getUser(uid);
        const e164Phone = toE164BR(finalPhone);
        if (!e164Phone) return res.status(400).send({ error: 'Telefone inválido.' });
        await admin.auth().updateUser(uid, { email: finalEmail, displayName: finalName, phoneNumber: e164Phone });
        try {
            await db.runTransaction(async (tx) => {
                const profileRef = db.collection('userProfiles').doc(uid);
                const now = admin.firestore.FieldValue.serverTimestamp();
                tx.update(profileRef, { name: finalName, email: finalEmail, phone: finalPhone, document: finalDocument, updatedBy: adminUid, updatedAt: now });
                tx.update(teacherRef, { name: finalName, email: finalEmail, phone: finalPhone, document: finalDocument, authUid: uid, updatedBy: adminUid, updatedAt: now });
            });
        } catch (error) {
            await admin.auth().updateUser(uid, { email: authBefore.email, displayName: authBefore.displayName, ...(authBefore.phoneNumber ? { phoneNumber: authBefore.phoneNumber } : {}) });
            throw error;
        }
        await writeIdentityAudit('IDENTITY_UPDATED', adminUid, uid, { type: 'teacher', teacherId });
        return res.status(200).send({ message: 'Professor atualizado com sucesso.' });
    } catch (error: any) {
        if (error.code === 'CPF_INVALID') return res.status(400).send({ error: 'CPF inválido.' });
        if (error.code === 'CPF_DUPLICATE') return res.status(409).send({ error: `CPF já pertence a ${error.owner || 'outro usuário'}.` });
        if (error.code === 'EMAIL_DUPLICATE' || error.code === 'auth/email-already-exists') return res.status(409).send({ error: `E-mail já pertence a ${error.owner || 'outro usuário'}.` });
        console.error('Erro ao atualizar professor:', error);
        return res.status(500).send({ error: error.message || 'Não foi possível atualizar o professor.' });
    }
};

export const deactivateTeacherProfile = async (req: Request, res: Response) => {
    try {
        const db = admin.firestore();
        const ref = db.collection('teachers').doc(req.params.teacherId);
        const snap = await ref.get();
        if (!snap.exists) return res.status(404).send({ error: 'Professor não encontrado.' });
        const data = snap.data() as any;
        if (data.name === 'A DEFINIR') return res.status(400).send({ error: 'O professor A DEFINIR não pode ser inativado.' });
        const activeClass = await db.collection('classes').where('teacherId', '==', req.params.teacherId).where('isActive', '==', true).limit(1).get();
        if (!activeClass.empty) return res.status(409).send({ error: 'Não é possível inativar professor alocado em turma ativa.' });
        const now = admin.firestore.FieldValue.serverTimestamp();
        await db.runTransaction(async (tx) => {
            tx.update(ref, { isActive: false, updatedBy: req.user?.uid, updatedAt: now });
            if (data.authUid) tx.update(db.collection('userProfiles').doc(data.authUid), { isActive: false, updatedBy: req.user?.uid, updatedAt: now });
        });
        if (data.authUid) {
            try {
                await admin.auth().updateUser(data.authUid, { disabled: true });
            } catch (authError) {
                await db.runTransaction(async (tx) => tx.update(ref, { isActive: true, updatedBy: req.user?.uid, updatedAt: admin.firestore.FieldValue.serverTimestamp() }));
                if (data.authUid) await db.collection('userProfiles').doc(data.authUid).update({ isActive: true, updatedBy: req.user?.uid, updatedAt: admin.firestore.FieldValue.serverTimestamp() });
                throw authError;
            }
            await writeIdentityAudit('IDENTITY_DEACTIVATED', req.user?.uid, data.authUid, { type: 'teacher', teacherId: req.params.teacherId });
        }
        return res.status(200).send({ message: 'Professor inativado com sucesso.' });
    } catch (error) {
        console.error('Erro ao inativar professor:', error);
        return res.status(500).send({ error: 'Não foi possível inativar o professor.' });
    }
};


// export const deleteUser = async (req: Request, res: Response) => {
//     try {
//         const { userId } = req.params;
//         const adminUid = req.user?.uid;

//         if (!adminUid) {
//             return res.status(403).send({ error: 'ID do administrador não encontrado na autenticação.' });
//         }

//         // --- 1. Deletar do Firebase Auth ---
//         await admin.auth().deleteUser(userId);

//         // --- 2. Deletar do Firestore ---
//         const userProfileRef = admin.firestore().collection('userProfiles').doc(userId);
//         await userProfileRef.delete();

//         // TODO: Implementar a lógica de log, se necessário.
//         // A função antiga criava um log. Podemos replicar isso aqui.
//         // await admin.firestore().collection('logs').add({ ... });

//         console.log(`Usuário (UID: ${userId}) deletado com sucesso pelo admin (UID: ${adminUid}).`);
//         return res.status(200).send({ message: 'Usuário deletado com sucesso.' });

//     } catch (error: any) {
//         console.error(`Erro ao deletar usuário ${req.params.userId}:`, error);
//         if (error.code === 'auth/user-not-found') {
//             // Se o usuário não existe no Auth, talvez ainda exista no Firestore.
//             // Tentamos deletar do Firestore mesmo assim.
//             try {
//                 await admin.firestore().collection('userProfiles').doc(req.params.userId).delete();
//                 return res.status(200).send({ message: 'Usuário não encontrado no Auth, mas perfil do Firestore foi removido.' });
//             } catch (dbError) {
//                 console.error('Erro ao deletar perfil do Firestore:', dbError);
//                 return res.status(404).send({ error: 'Usuário não encontrado no Auth nem no Firestore.' });
//             }
//         }
//         return res.status(500).send({ error: 'Ocorreu um erro interno no servidor.' });
//     }
// };

export const deleteUser = async (req: Request, res: Response) => {
    try {
        const { userId } = req.params;
        const adminUid = req.user?.uid;

        if (!adminUid) {
            return res.status(403).send({ error: 'ID do administrador não encontrado na autenticação.' });
        }

        // --- 0. Buscar perfil para saber role ---
        const userProfileRef = admin.firestore().collection('userProfiles').doc(userId);
        const userProfileSnap = await userProfileRef.get();

        if (!userProfileSnap.exists) {
            return res.status(404).send({ error: 'Perfil do usuário não encontrado no Firestore.' });
        }

        const userProfile = userProfileSnap.data() as any;
        const roles = Array.isArray(userProfile?.roles) ? userProfile.roles : [];

        // --- 0.1 Se for teacher, verificar dependências (turmas) ---
        if (roles.includes('teacher') || userProfile?.role === 'teacher') {
            const classesSnap = await admin
                .firestore()
                .collection('classes')
                .where('teacherId', '==', userId)
                .where('isActive', '==', true)
                .limit(1)
                .get();

            if (!classesSnap.empty) {
                return res.status(409).send({
                    error: 'Não é possível deletar este professor, pois ele possui turmas ativas associadas.',
                });
            }
        }

        const db = admin.firestore();
        const [teacherSnap, parentSnap, responsibleSnap] = await Promise.all([
            db.collection('teachers').where('authUid', '==', userId).get(),
            db.collection('parents').where('authUid', '==', userId).get(),
            db.collection('financialResponsibles').where('authUid', '==', userId).get(),
        ]);
        const parentIds = parentSnap.docs.map((item) => item.id);
        const responsibleIds = responsibleSnap.docs.map((item) => item.id);
        const linkedStudents = (await db.collection('students').get()).docs.filter((student) => {
            const data = student.data();
            return parentIds.includes(data.parentOneId) || parentIds.includes(data.parentTwoId) || responsibleIds.includes(data.financialResponsibleId);
        });
        if (linkedStudents.length > 0) {
            return res.status(409).send({ error: 'Não é possível excluir este usuário porque ele está vinculado a alunos. Inative o usuário ou remova os vínculos primeiro.' });
        }

        // Remove perfil e projeções em uma operação Firestore. Se o Auth
        // falhar, todos os documentos são restaurados antes de responder.
        const projectionDocs = [
            ...teacherSnap.docs.map((item) => ({ ref: item.ref, data: item.data() })),
            ...parentSnap.docs.map((item) => ({ ref: item.ref, data: item.data() })),
            ...responsibleSnap.docs.map((item) => ({ ref: item.ref, data: item.data() })),
            { ref: userProfileRef, data: userProfile },
        ];
        const deleteBatch = db.batch();
        projectionDocs.forEach((item) => deleteBatch.delete(item.ref));
        await deleteBatch.commit();
        try {
            await admin.auth().deleteUser(userId);
        } catch (authError) {
            const restoreBatch = db.batch();
            projectionDocs.forEach((item) => restoreBatch.set(item.ref, item.data));
            await restoreBatch.commit();
            throw authError;
        }

        console.log(`Usuário (UID: ${userId}) deletado com sucesso pelo admin (UID: ${adminUid}).`);
        await writeIdentityAudit('IDENTITY_DELETED', adminUid, userId, { type: 'user' });
        return res.status(200).send({ message: 'Usuário deletado com sucesso.' });

    } catch (error: any) {
        console.error(`Erro ao deletar usuário ${req.params.userId}:`, error);
        try { await writeIdentityAudit('IDENTITY_OPERATION_FAILED', req.user?.uid, req.params.userId, { operation: 'delete', error: error.message || String(error) }); } catch (auditError) { console.error('Falha ao registrar auditoria de erro:', auditError); }

        if (error.code === 'auth/user-not-found') {
            // Se não existe no Auth, tenta remover perfil
            try {
                await admin.firestore().collection('userProfiles').doc(req.params.userId).delete();
                return res.status(200).send({
                    message: 'Usuário não encontrado no Auth, mas perfil do Firestore foi removido.',
                });
            } catch (dbError) {
                console.error('Erro ao deletar perfil do Firestore:', dbError);
                return res.status(404).send({ error: 'Usuário não encontrado no Auth nem no Firestore.' });
            }
        }

        return res.status(500).send({ error: 'Ocorreu um erro interno no servidor.' });
    }
};


export const clearPasswordClaim = async (req: Request, res: Response) => {
    const userId = req.user!.uid;

    try {
        // 1. Pega os claims atuais do usuário
        const { customClaims } = await admin.auth().getUser(userId);

        // Se não houver claims ou o claim específico não existir, não faz nada.
        if (!customClaims || !customClaims.mustChangePassword) {
            return res.status(200).send({ message: 'Nenhum claim para limpar.' });
        }

        // 2. Cria um novo objeto de claims, omitindo APENAS o 'mustChangePassword'
        // Esta é a "desestruturação com resto" que remove a propriedade.
        const { mustChangePassword, ...remainingClaims } = customClaims;

        // 3. Salva de volta APENAS os claims restantes (como o 'role')
        await admin.auth().setCustomUserClaims(userId, remainingClaims);

        console.log(`Claim 'mustChangePassword' [${mustChangePassword}] removido para o usuário ${userId}. Claims restantes:`, remainingClaims);
        res.status(200).send({ message: 'Claim de senha removido com sucesso.' });

    } catch (error: any) {
        console.error(`Erro ao limpar claim de senha para ${userId}:`, error);
        res.status(500).send({ error: 'Falha ao remover o claim de senha.' });
    }
};

/**
 * Baixa um arquivo de contrato privado do Supabase e o serve para o cliente.
 * Acesso é verificado pelo middleware de autenticação.
 */
export const getContractFile = async (req: Request, res: Response) => {
    try {
        const { studentId } = req.params;
        const requestingUser = req.user;

        if (!requestingUser) {
            return res.status(403).send({ error: 'Usuário não autenticado.' });
        }

        // --- Lógica de Autorização ---
        const studentRef = admin.firestore().collection('students').doc(studentId);
        const studentDoc = await studentRef.get();

        if (!studentDoc.exists) {
            return res.status(404).send({ error: 'Aluno não encontrado.' });
        }

        const studentData = studentDoc.data()!;
        const userProfileRef = admin.firestore().collection('userProfiles').doc(requestingUser.uid);
        const userProfileDoc = await userProfileRef.get();
        const userProfileData = userProfileDoc.data() || {};
        const userRoles = Array.isArray(userProfileData.roles) ? userProfileData.roles : [];
        const financialResponsibleIds = Array.isArray(userProfileData.financialResponsibleIds) ? userProfileData.financialResponsibleIds : [];

        // Contratos e valores são dados financeiros: pais que não são
        // responsáveis financeiros não podem acessá-los.
        const responsibleDoc = studentData.financialResponsibleId
            ? await admin.firestore().collection('financialResponsibles').doc(studentData.financialResponsibleId).get()
            : null;
        const responsibleData = responsibleDoc?.exists ? responsibleDoc.data() : null;
        const isAuthorized =
            userRoles.some((role: string) => ['root', 'admin', 'editor'].includes(role)) ||
            userRoles.includes('financialResponsible') && financialResponsibleIds.includes(studentData.financialResponsibleId);

        if (!isAuthorized) {
            return res.status(403).send({ error: 'Você não tem permissão para visualizar este contrato.' });
        }

        if (!studentData.contractUrl) {
            return res.status(404).send({ error: 'Este aluno não possui um contrato salvo.' });
        }

        // --- Download do Arquivo do Supabase ---
        const { data: fileData, error: downloadError } = await supabaseAdmin.storage
            .from('contracts')
            .download(studentData.contractUrl);

        if (downloadError) {
            throw downloadError;
        }

        // --- Servir o Arquivo para o Frontend ---
        // Converte o Blob para um Buffer
        const buffer = Buffer.from(await fileData.arrayBuffer());

        // Define os cabeçalhos da resposta para indicar que é um PDF
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `inline; filename="contrato.pdf"`); // 'inline' sugere ao navegador para abrir, não baixar

        // Envia o buffer do arquivo como resposta
        res.send(buffer);

    } catch (error: any) {
        console.error(`Erro ao buscar contrato para o aluno ${req.params.studentId}:`, error);
        res.status(500).send({ error: 'Não foi possível carregar o contrato.' });
    }
};

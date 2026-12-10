// Em: src/types.ts

import { Timestamp } from 'firebase-admin/firestore';

// --- TIPOS DE DADOS PRINCIPAIS ---

export interface FinancialResponsible {
    id: string;
    name: string;
    email: string;
    phone: string;
    document: string;
    address: {
        street: string;
        number: string;
        complement?: string;
        neighborhood: string;
        city: string;
        state: string;
        zipCode: string;
    };
}

export interface Student {
    id: string;
    name: string;
    financialResponsibleId: string;
    activeYears?: number[];
    // Adicione outros campos de Student se precisar
}

export interface Course {
    id: string;
    name: string;
}

export interface StudentSubscription {
    id: string;
    studentId: string;
    classId: string;
    courseId: string; // Assumindo que você tem isso na inscrição
    year: number;
    isActive: boolean;
    fullPrice: number;
    finalPrice: number;
    startDate?: Timestamp;
    discounts: {
        hasFamilyDiscount: boolean;
        hasSecondCourseDiscount: boolean;
        hasEmployeeDiscount: boolean;
        customDiscountPercentage: number;
    };
}

export interface Enrollment {
    isExempt: boolean;
    totalValue: number;
}

export type ContractSignatureScenario = 'both_sign' | 'school_only_after_parent_signed';
export type ContractSignerRole = 'parent' | 'school';
export type ContractSignerStatus = 'new' | 'viewed' | 'signed' | 'refused' | 'unknown';

export interface ContractSignerState {
    role: ContractSignerRole;
    providerToken?: string | null;
    name: string;
    email?: string | null;
    status: ContractSignerStatus;
    signedAt?: Timestamp | null;
    lastViewedAt?: Timestamp | null;
}

export interface Contract {
    id: string;
    studentIds: string[];
    financialResponsibleId: string;
    year: number;
    status: 'pending' | 'sent_to_signature' | 'signed' | 'declined' | 'expired' | 'deleted';
    createdAt: Timestamp;
    updatedAt: Timestamp;
    signedAt: Timestamp | null;
    provider?: 'ZapSign' | null;
    providerToken?: string | null;
    zapSignToken?: string | null;
    providerStatus?: string | null;
    signatureScenario?: ContractSignatureScenario | null;
    providerSigners?: ContractSignerState[];
    signatureVersion?: number;
    invalidatedProviderTokens?: string[];
    signedFileUrl?: string | null;
    signedFilePath?: string | null;
    signedFileSha256?: string | null;
    signedFileSize?: number | null;
    signedFileUrlFetchedAt?: Timestamp | null;
    declinedReason?: string | null;
    providerLastEventAt?: Timestamp | null;
    templateSnapshot?: any;
}

export interface ContractAddendum {
    id: string;
    contractId: string;
    year: number;
    financialResponsibleId: string;
    templateSnapshot?: any;
    reason: {
        type: 'MODALITY_CHANGE' | 'FREQUENCY_CHANGE' | 'SIBLING_ADDED' | 'SIBLING_REMOVED' | 'NEW_MODALITY_ADDED' | 'MODALITY_REMOVED' | 'OTHER';
        description: string;
    };
    snapshot: {
        before: Record<string, any>;
        after: Record<string, any>;
        reasonTypes?: ContractAddendum['reason']['type'][];
        otherReasonDescriptions?: string[];
        enrollmentFeeOriginal?: number;
        enrollmentFeeUpdated?: number;
        enrollmentFeeDifference?: number;
    };
    status: 'pending' | 'sent' | 'signed' | 'declined' | 'expired' | 'deleted';
    signatureVersion?: number;
    invalidatedProviderTokens?: string[];
    provider?: 'ZapSign' | null;
    providerToken?: string | null;
    signedFileUrl?: string | null;
    zapSignToken?: string | null;
    providerStatus?: string | null;
    signatureScenario?: ContractSignatureScenario | null;
    providerSigners?: ContractSignerState[];
    signedFilePath?: string | null;
    signedFileSha256?: string | null;
    signedFileSize?: number | null;
    signedFileUrlFetchedAt?: Timestamp | null;
    declinedReason?: string | null;
    providerLastEventAt?: Timestamp | null;
    generatedAt: Timestamp;
    sentAt?: Timestamp | null;
    signedAt?: Timestamp | null;
}

export interface AddendumSessionData {
    addendumId: string;
    contractId: string;
    year: number;
    financialResponsible: FinancialResponsible;
    reason: ContractAddendum['reason'];
    subscriptionItems: ContractSessionData['subscriptionItems'];
    enrollmentFeeOriginal: number;
    enrollmentFeeUpdated: number;
    enrollmentFeeDifference: number;
    totalFullPrice: number;
    totalAppliedPrice: number;
    generatedAt: Timestamp;
    providerStatus?: string | null;
    signatureScenario?: ContractSignatureScenario | null;
    providerSigners?: ContractSignerState[];
    templateSnapshot?: any;
}


// --- TIPO DE DADOS PARA O TEMPLATE DO CONTRATO ---

export interface ContractSessionData {
    year: number,
    status: 'pending' | 'sent_to_signature' | 'signed' | 'declined' | 'expired' | 'deleted';
    providerStatus?: string | null;
    signatureScenario?: ContractSignatureScenario | null;
    providerSigners?: ContractSignerState[];
    templateSnapshot?: any;
    financialResponsible: FinancialResponsible;
    subscriptionItems: Array<{
        studentName: string;
        courseName: string;
        startDate: string;
        endDate: string;
        fullPrice: number;
        appliedPrice: number;
        discountReason: string;
    }>;
    enrollmentFee: number;
    totalFullPrice: number;
    totalAppliedPrice: number;
}
